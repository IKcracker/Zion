import {
  budgetState,
  estimateCost,
  findCatalogueModel,
  MODEL_SQL,
  toModelDefinition,
  type AIProvider,
  type EmbedderDeps,
  type ModelDefinition,
  type ModelRow,
  type ProviderFactory,
  type UsageEntry,
} from "@zion/ai";
import type { PrivilegedDatabase, Queryable, ScopedDatabase } from "@zion/database";
import {
  GitHubClient,
  githubConfigSchema,
  githubCredentialSchema,
  integrationContext,
  ZohoDeskClient,
  zohoConfigSchema,
  zohoCredentialSchema,
  type HttpOptions,
} from "@zion/integrations";
import type { McpServiceDeps } from "@zion/mcp";
import { aiProviderContext, type Vault } from "@zion/security";

/** Dependencies of the support worker jobs (D-044). */
export interface SupportDeps {
  /** Runs reads, retrieval and tool calls as a person (RLS applies). */
  db: ScopedDatabase;
  /** Writes investigation output and delivery state, scoped explicitly to one record. */
  privileged: PrivilegedDatabase;
  vault: Vault | null;
  mcp: McpServiceDeps;
  createProvider: ProviderFactory;
  simulatedEnabled: boolean;
  createEmbedder?: EmbedderDeps["createEmbedder"];
  /** Injected in tests: fake GitHub / Zoho endpoints. */
  http?: HttpOptions;
}

export class SupportError extends Error {
  override name = "SupportError";
  constructor(
    message: string,
    /** Worth another attempt (provider outage), as opposed to a configuration problem. */
    readonly retryable = false,
  ) {
    super(message);
  }
}

export interface ResolvedModel {
  modelRowId: string;
  model: ModelDefinition;
  provider: AIProvider;
}

/**
 * The model for support work: the requested one, else the project's default, else the
 * organisation's. Read as the person, so they must be able to use AI and see the provider key.
 */
export async function resolveModel(
  deps: SupportDeps,
  tx: Queryable,
  input: { organisationId: string; projectId: string; modelId: string | null },
): Promise<ResolvedModel> {
  const { rows } = await tx.query<ModelRow>(
    `${MODEL_SQL} where m.organisation_id = $1 and m.enabled and p.status = 'active'
       and (m.id = $3 or m.id = (select default_ai_model_id from public.projects where id = $2) or m.is_default)
     order by (m.id = $3) desc nulls last,
       (m.id = (select default_ai_model_id from public.projects where id = $2)) desc nulls last
     limit 1`,
    [input.organisationId, input.projectId, input.modelId],
  );
  const row = rows[0];
  if (!row) {
    throw new SupportError("No AI model is available. An admin can enable one in AI settings.");
  }
  if (row.providerKind === "simulated" && !deps.simulatedEnabled) {
    throw new SupportError("The simulated model is not enabled on this server.");
  }
  let apiKey: string | null = null;
  if (row.providerKind !== "simulated") {
    const secret = (
      await tx.query<{ ciphertext: string }>(
        "select ciphertext from private.ai_provider_secret($1)",
        [row.providerId],
      )
    ).rows[0];
    if (!secret || !deps.vault) throw new SupportError("The AI provider has no usable API key.");
    apiKey = deps.vault.decrypt(
      secret.ciphertext,
      aiProviderContext(row.organisationId, row.providerId),
    );
  }
  const model = toModelDefinition(row);
  return { modelRowId: row.id, model, provider: deps.createProvider(model.provider, apiKey) };
}

export async function assertBudget(tx: Queryable, organisationId: string, projectId: string) {
  const budget = await budgetState(tx, organisationId, projectId);
  if (budget.exceeded) throw new SupportError(budget.message!);
}

/** One `ai_usage` row per provider call; returns the totals. */
export async function recordUsage(
  deps: SupportDeps,
  input: {
    organisationId: string;
    projectId: string;
    userId: string;
    model: ModelDefinition;
    usage: UsageEntry[];
    purpose: "investigation" | "classification" | "agent" | "report";
    investigationId?: string;
    agentRunId?: string;
  },
) {
  const totals = { input: 0, output: 0, cost: 0 };
  for (const entry of input.usage) {
    const pricing =
      entry.model === input.model.id
        ? input.model.pricing
        : (findCatalogueModel(input.model.provider, entry.model)?.pricing ?? input.model.pricing);
    const cost = estimateCost(pricing, entry);
    totals.input += entry.inputTokens + entry.cacheReadTokens + entry.cacheWriteTokens;
    totals.output += entry.outputTokens;
    totals.cost += cost;
    await deps.privileged.query(
      `insert into public.ai_usage (organisation_id, project_id, user_id, provider_kind, model_name,
         input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, purpose, investigation_id,
         agent_run_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        input.organisationId,
        input.projectId,
        input.userId,
        input.model.provider,
        entry.model.slice(0, 100),
        entry.inputTokens,
        entry.outputTokens,
        entry.cacheReadTokens,
        entry.cacheWriteTokens,
        cost,
        input.purpose,
        input.investigationId ?? null,
        input.agentRunId ?? null,
      ],
    );
  }
  return totals;
}

// ───────────────────────────── Integrations ─────────────────────────────

export interface IntegrationRow {
  id: string;
  organisationId: string;
  kind: "webhook" | "zoho_desk" | "github";
  status: string;
  projectId: string | null;
  config: Record<string, unknown>;
}

/** Decrypted secret of an integration (privileged; the caller scopes the integration first). */
export async function integrationSecret(
  deps: Pick<SupportDeps, "privileged" | "vault">,
  integration: IntegrationRow,
  field: "credential" | "webhook_secret",
): Promise<string> {
  const { rows } = await deps.privileged.query<{ value: string | null }>(
    `select ${field === "credential" ? "s.credential" : "s.webhook_secret"} as value
     from private.integration_secrets s join public.integrations i on i.id = s.integration_id
     where s.integration_id = $1 and i.organisation_id = $2`,
    [integration.id, integration.organisationId],
  );
  const envelope = rows[0]?.value;
  if (!envelope)
    throw new SupportError(
      `The integration has no ${field === "credential" ? "credential" : "webhook secret"}.`,
    );
  if (!deps.vault) throw new SupportError("The credential vault is not configured.");
  return deps.vault.decrypt(
    envelope,
    integrationContext(integration.organisationId, integration.id, field),
  );
}

export async function githubClient(deps: SupportDeps, integration: IntegrationRow) {
  const config = githubConfigSchema.parse(integration.config);
  const { token } = githubCredentialSchema.parse(
    JSON.parse(await integrationSecret(deps, integration, "credential")),
  );
  return new GitHubClient(config, token, deps.http);
}

export async function zohoClient(deps: SupportDeps, integration: IntegrationRow) {
  const config = zohoConfigSchema.parse(integration.config);
  const credential = zohoCredentialSchema.parse(
    JSON.parse(await integrationSecret(deps, integration, "credential")),
  );
  return { config, client: new ZohoDeskClient(integration.id, config, credential, deps.http) };
}

export const INTEGRATION_COLUMNS = `i.id, i.organisation_id as "organisationId", i.kind::text as kind,
  i.status::text as status, i.project_id as "projectId", i.config`;

/** The project's active GitHub integration, if any. */
export async function projectGitHub(db: Queryable, organisationId: string, projectId: string) {
  const { rows } = await db.query<IntegrationRow>(
    `select ${INTEGRATION_COLUMNS} from public.integrations i
     where i.organisation_id = $1 and i.project_id = $2 and i.kind = 'github' and i.status = 'active'
     order by i.created_at limit 1`,
    [organisationId, projectId],
  );
  return rows[0] ?? null;
}
