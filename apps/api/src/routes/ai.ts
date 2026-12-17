import {
  catalogueFor,
  executeTurn,
  MODEL_SQL,
  prepareTurn,
  type ModelRow,
  type ProviderKind,
} from "@zion/ai";
import { can } from "@zion/auth";
import type { Queryable } from "@zion/database";
import { forbidden, HttpError, ok } from "@zion/http";
import { aiProviderContext } from "@zion/security";
import {
  aiProviderKeySchema,
  aiSettingsSchema,
  createAiProviderSchema,
  createConversationSchema,
  idSchema,
  listConversationsQuery,
  organisationScopeQuery,
  sendMessageSchema,
  updateAiModelSchema,
  updateAiProviderSchema,
  updateConversationSchema,
  usageLimitSchema,
  usageQuery,
} from "@zion/validators";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import { callerOf, found, requireMember, requirePermission } from "../lib/access";
import type { ApiDeps } from "../lib/context";
import { many, one, updateSet } from "../lib/sql";

/**
 * AI workspace API (ZION-041 … ZION-055): providers and models (admins), conversations and
 * streamed messages (members with `ai.chat`), usage and monthly limits. Provider keys are
 * write-only: they are encrypted here and never returned.
 */
const params = z.object({ id: idSchema });
const MAX_TURN_MS = 10 * 60 * 1000;

const PROVIDER_COLUMNS = `p.id, p.organisation_id, p.kind, p.name, p.status, p.has_credential, p.key_hint,
  p.available_models, p.last_validated_at, p.last_error, p.created_at, p.updated_at,
  (select count(*) from public.ai_models m where m.provider_id = p.id and m.enabled)::int as enabled_models`;

const CONVERSATION_COLUMNS = `c.id, c.organisation_id, c.project_id, p.name as project_name, p.code as project_code,
  c.environment_id, e.name as environment_name, e.kind as environment_kind, c.model_id,
  m.display_name as model_name, m.model_id as model_key, pv.kind as provider_kind, c.title,
  c.visibility, c.tools_enabled, c.knowledge_enabled, c.created_by, pf.full_name as created_by_name, c.archived_at,
  c.last_message_at, c.created_at, (c.created_by = auth.uid()) as is_owner`;
const CONVERSATION_FROM = `from public.ai_conversations c
  join public.projects p on p.id = c.project_id
  left join public.project_environments e on e.id = c.environment_id
  join public.ai_models m on m.id = c.model_id
  join public.ai_providers pv on pv.id = m.provider_id
  left join public.profiles pf on pf.id = c.created_by`;

function keyHint(key: string): string {
  return `…${key.slice(-4)}`;
}

export async function aiRoutes(app: FastifyInstance, deps: ApiDeps) {
  const { db, ai } = deps;
  const scoped = <T>(request: FastifyRequest, fn: (tx: Queryable) => Promise<T>) =>
    db.asUser(callerOf(request), fn);
  /** Turns running in this process, by conversation (Stop and disconnects abort them). */
  const running = new Map<string, AbortController>();

  async function loadProvider(tx: Queryable, id: string) {
    const provider = found(
      await one<{
        id: string;
        organisationId: string;
        kind: ProviderKind;
        status: string;
        hasCredential: boolean;
        lastValidatedAt: string | null;
        lastError: string | null;
      }>(tx, `select ${PROVIDER_COLUMNS} from public.ai_providers p where p.id = $1`, [id]),
      "Provider",
    );
    const role = await requireMember(tx, provider.organisationId);
    requirePermission(role, "credentials.manage");
    return provider;
  }

  function encryptKey(organisationId: string, providerId: string, apiKey: string) {
    if (!ai.vault)
      throw new HttpError(503, "SERVICE_UNAVAILABLE", "The credential vault is not configured.");
    return ai.vault.encrypt(apiKey, aiProviderContext(organisationId, providerId));
  }

  /** A model a conversation may use: enabled, and its provider active (simulated only if allowed). */
  async function usableModel(tx: Queryable, organisationId: string, modelId: string) {
    const model = await one<ModelRow>(
      tx,
      `${MODEL_SQL} where m.id = $1 and m.organisation_id = $2`,
      [modelId, organisationId],
    );
    if (
      !model?.enabled ||
      model.providerStatus !== "active" ||
      (model.providerKind === "simulated" && !ai.simulatedEnabled)
    ) {
      throw new HttpError(
        400,
        "BAD_REQUEST",
        "That model is not available. Choose an enabled model.",
      );
    }
    return model;
  }

  // ───────────────────────────── Providers ─────────────────────────────

  app.get("/ai/providers", async (request) => {
    const { organisationId } = organisationScopeQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const role = await requireMember(tx, organisationId);
        const providers = await many<Record<string, unknown>>(
          tx,
          `select ${PROVIDER_COLUMNS} from public.ai_providers p where p.organisation_id = $1 order by p.name`,
          [organisationId],
        );
        const admin = can(role, "credentials.manage");
        return providers.map((p) => (admin ? p : { ...p, keyHint: null, lastError: null }));
      }),
    );
  });

  app.post("/ai/providers", async (request, reply) => {
    const input = createAiProviderSchema.parse(request.body);
    if (input.kind === "simulated" && !ai.simulatedEnabled) {
      throw new HttpError(
        400,
        "BAD_REQUEST",
        "The simulated provider is not enabled on this server.",
      );
    }
    const caller = callerOf(request);
    const provider = await scoped(request, async (tx) => {
      const role = await requireMember(tx, input.organisationId);
      requirePermission(role, "credentials.manage");
      const created = await one<{ id: string }>(
        tx,
        `insert into public.ai_providers (organisation_id, kind, name, status, created_by)
         values ($1, $2, $3, $4, $5) returning id`,
        [
          input.organisationId,
          input.kind,
          input.name,
          input.kind === "simulated" ? "active" : "draft",
          caller.userId,
        ],
      );
      const providerId = created!.id;
      if (input.apiKey) {
        const { envelope, keyId } = encryptKey(input.organisationId, providerId, input.apiKey);
        await tx.query("select private.store_ai_provider_secret($1, $2, $3, $4)", [
          providerId,
          envelope,
          keyId,
          keyHint(input.apiKey),
        ]);
      }
      const hasDefault = await one<{ id: string }>(
        tx,
        "select id from public.ai_models where organisation_id = $1 and is_default",
        [input.organisationId],
      );
      let defaultSet = Boolean(hasDefault);
      for (const model of catalogueFor(input.kind)) {
        const enabled = model.recommended === true;
        const isDefault = enabled && !defaultSet;
        if (isDefault) defaultSet = true;
        await tx.query(
          `insert into public.ai_models (organisation_id, provider_id, model_id, display_name, context_window,
             max_output_tokens, supports_tools, input_price, output_price, cache_read_price,
             cache_write_price, enabled, is_default)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            input.organisationId,
            providerId,
            model.id,
            model.displayName,
            model.contextWindow,
            model.maxOutputTokens,
            model.supportsTools,
            model.pricing.input,
            model.pricing.output,
            model.pricing.cacheRead ?? null,
            model.pricing.cacheWrite ?? null,
            enabled,
            isDefault,
          ],
        );
      }
      return one(tx, `select ${PROVIDER_COLUMNS} from public.ai_providers p where p.id = $1`, [
        providerId,
      ]);
    });
    return reply.code(201).send(ok(request, provider));
  });

  app.patch("/ai/providers/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateAiProviderSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const provider = await loadProvider(tx, id);
        if (input.status === "active") {
          const ready =
            provider.kind === "simulated"
              ? ai.simulatedEnabled
              : provider.hasCredential &&
                provider.lastValidatedAt !== null &&
                provider.lastError === null;
          if (!ready)
            throw new HttpError(
              409,
              "CONFLICT",
              "Test the provider successfully before activating it.",
            );
        }
        const { clause, values } = updateSet(input, ["name", "status"], 2);
        await tx.query(`update public.ai_providers set ${clause} where id = $1`, [id, ...values]);
        return one(tx, `select ${PROVIDER_COLUMNS} from public.ai_providers p where p.id = $1`, [
          id,
        ]);
      }),
    );
  });

  app.put("/ai/providers/:id/credential", async (request) => {
    const { id } = params.parse(request.params);
    const { apiKey } = aiProviderKeySchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const provider = await loadProvider(tx, id);
        if (provider.kind === "simulated")
          throw new HttpError(400, "BAD_REQUEST", "The simulated provider has no key.");
        const { envelope, keyId } = encryptKey(provider.organisationId, id, apiKey);
        await tx.query("select private.store_ai_provider_secret($1, $2, $3, $4)", [
          id,
          envelope,
          keyId,
          keyHint(apiKey),
        ]);
        return one(tx, `select ${PROVIDER_COLUMNS} from public.ai_providers p where p.id = $1`, [
          id,
        ]);
      }),
    );
  });

  app.post("/ai/providers/:id/test", async (request) => {
    const { id } = params.parse(request.params);
    const { provider, apiKey } = await scoped(request, async (tx) => {
      const p = await loadProvider(tx, id);
      if (p.kind === "simulated") return { provider: p, apiKey: null };
      const secret = await one<{ ciphertext: string }>(
        tx,
        "select ciphertext from private.ai_provider_secret($1)",
        [id],
      );
      if (!secret) throw new HttpError(409, "CONFLICT", "Add an API key before testing.");
      if (!ai.vault)
        throw new HttpError(503, "SERVICE_UNAVAILABLE", "The credential vault is not configured.");
      return {
        provider: p,
        apiKey: ai.vault.decrypt(secret.ciphertext, aiProviderContext(p.organisationId, id)),
      };
    });
    if (provider.kind === "simulated" && !ai.simulatedEnabled) {
      throw new HttpError(409, "CONFLICT", "The simulated provider is not enabled on this server.");
    }
    const result = await ai.createProvider(provider.kind, apiKey).validateConnection();
    const catalogue = catalogueFor(provider.kind).map((m) => m.id);
    const available =
      provider.kind === "simulated"
        ? catalogue
        : catalogue.filter((m) => result.models.includes(m));
    const updated = await scoped(request, async (tx) => {
      await tx.query(
        `update public.ai_providers set last_validated_at = now(), last_error = $2, available_models = $3,
           status = case when $4 and status = 'draft' then 'active'::public.ai_provider_status else status end
         where id = $1`,
        [
          id,
          result.ok ? null : (result.error ?? "Validation failed.").slice(0, 500),
          available,
          result.ok,
        ],
      );
      return one(tx, `select ${PROVIDER_COLUMNS} from public.ai_providers p where p.id = $1`, [id]);
    });
    return ok(request, {
      ok: result.ok,
      error: result.error ?? null,
      availableModels: available,
      provider: updated,
    });
  });

  app.delete("/ai/providers/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadProvider(tx, id);
        const used = await one<{ n: number }>(
          tx,
          `select count(*)::int as n from public.ai_conversations c join public.ai_models m on m.id = c.model_id
           where m.provider_id = $1`,
          [id],
        );
        if ((used?.n ?? 0) > 0) {
          throw new HttpError(
            409,
            "CONFLICT",
            "Conversations use this provider's models. Disable it instead.",
          );
        }
        await tx.query("delete from public.ai_providers where id = $1", [id]);
        return { id, deleted: true };
      }),
    );
  });

  // ───────────────────────────── Models and settings ─────────────────────────────

  app.get("/ai/models", async (request) => {
    const { organisationId } = organisationScopeQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, organisationId);
        const models = await many<
          Record<string, unknown> & {
            providerKind: string;
            providerStatus: string;
            enabled: boolean;
          }
        >(
          tx,
          `select m.id, m.organisation_id, m.provider_id, p.name as provider_name, p.kind as provider_kind,
             p.status as provider_status, m.model_id, m.display_name, m.context_window, m.max_output_tokens,
             m.supports_tools, m.input_price::float8 as input_price, m.output_price::float8 as output_price,
             m.cache_read_price::float8 as cache_read_price, m.cache_write_price::float8 as cache_write_price,
             m.enabled, m.is_default,
             (p.kind = 'simulated' or m.model_id = any (p.available_models)) as available
           from public.ai_models m join public.ai_providers p on p.id = m.provider_id
           where m.organisation_id = $1 order by p.name, m.display_name`,
          [organisationId],
        );
        return models.map((m) => ({
          ...m,
          usable:
            m.enabled &&
            m.providerStatus === "active" &&
            (m.providerKind !== "simulated" || ai.simulatedEnabled),
        }));
      }),
    );
  });

  app.patch("/ai/models/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateAiModelSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const model = found(
          await one<{ organisationId: string; enabled: boolean; isDefault: boolean }>(
            tx,
            "select organisation_id, enabled, is_default from public.ai_models where id = $1",
            [id],
          ),
          "Model",
        );
        const role = await requireMember(tx, model.organisationId);
        requirePermission(role, "credentials.manage");
        if (input.isDefault && input.enabled === false) {
          throw new HttpError(400, "BAD_REQUEST", "The default model must be enabled.");
        }
        if (input.isDefault) {
          await tx.query(
            "update public.ai_models set is_default = false where organisation_id = $1 and is_default",
            [model.organisationId],
          );
        }
        const changes: Record<string, unknown> = { ...input };
        if (input.enabled === false) changes.isDefault = false;
        const { clause, values } = updateSet(
          changes,
          [
            "enabled",
            "isDefault",
            "inputPrice",
            "outputPrice",
            "cacheReadPrice",
            "cacheWritePrice",
          ],
          2,
        );
        await tx.query(`update public.ai_models set ${clause} where id = $1`, [id, ...values]);
        return one(
          tx,
          `select id, model_id, display_name, enabled, is_default, input_price::float8 as input_price,
             output_price::float8 as output_price, cache_read_price::float8 as cache_read_price,
             cache_write_price::float8 as cache_write_price
           from public.ai_models where id = $1`,
          [id],
        );
      }),
    );
  });

  app.get("/ai/settings", async (request) => {
    const { organisationId } = organisationScopeQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, organisationId);
        return one(tx, "select ai_instructions from public.organisations where id = $1", [
          organisationId,
        ]);
      }),
    );
  });

  app.put("/ai/settings", async (request) => {
    const input = aiSettingsSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const role = await requireMember(tx, input.organisationId);
        requirePermission(role, "members.manage");
        await tx.query("update public.organisations set ai_instructions = $2 where id = $1", [
          input.organisationId,
          input.aiInstructions,
        ]);
        return { aiInstructions: input.aiInstructions };
      }),
    );
  });

  // ───────────────────────────── Conversations ─────────────────────────────

  app.get("/conversations", async (request) => {
    const query = listConversationsQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, query.organisationId);
        return many(
          tx,
          `select ${CONVERSATION_COLUMNS} ${CONVERSATION_FROM}
           where c.organisation_id = $1 and ($2::uuid is null or c.project_id = $2)
             and (c.archived_at is not null) = $3
           order by coalesce(c.last_message_at, c.created_at) desc limit 200`,
          [query.organisationId, query.projectId ?? null, query.archived === "true"],
        );
      }),
    );
  });

  app.post("/projects/:id/conversations", async (request, reply) => {
    const { id: projectId } = params.parse(request.params);
    const input = createConversationSchema.parse(request.body);
    const caller = callerOf(request);
    const conversation = await scoped(request, async (tx) => {
      const project = found(
        await one<{ organisationId: string; defaultAiModelId: string | null }>(
          tx,
          "select organisation_id, default_ai_model_id from public.projects where id = $1",
          [projectId],
        ),
        "Project",
      );
      const role = await requireMember(tx, project.organisationId);
      if (!can(role, "ai.chat")) throw forbidden("Your role cannot use the AI workspace.");
      if (input.environmentId) {
        found(
          await one(
            tx,
            "select id from public.project_environments where id = $1 and project_id = $2",
            [input.environmentId, projectId],
          ),
          "Environment",
        );
      }
      const orgDefault = await one<{ id: string }>(
        tx,
        "select id from public.ai_models where organisation_id = $1 and is_default",
        [project.organisationId],
      );
      const modelId = input.modelId ?? project.defaultAiModelId ?? orgDefault?.id;
      if (!modelId) {
        throw new HttpError(
          409,
          "CONFLICT",
          "No AI model is set up yet. An admin can add a provider in AI settings.",
        );
      }
      await usableModel(tx, project.organisationId, modelId);
      const created = await one<{ id: string }>(
        tx,
        `insert into public.ai_conversations (organisation_id, project_id, environment_id, model_id, title,
           visibility, tools_enabled, knowledge_enabled, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
        [
          project.organisationId,
          projectId,
          input.environmentId ?? null,
          modelId,
          input.title ?? "New conversation",
          input.visibility,
          input.toolsEnabled,
          input.knowledgeEnabled,
          caller.userId,
        ],
      );
      return one(tx, `select ${CONVERSATION_COLUMNS} ${CONVERSATION_FROM} where c.id = $1`, [
        created!.id,
      ]);
    });
    return reply.code(201).send(ok(request, conversation));
  });

  async function loadConversation(tx: Queryable, id: string) {
    const conversation = found(
      await one<
        Record<string, unknown> & {
          organisationId: string;
          isOwner: boolean;
          archivedAt: string | null;
          projectId: string;
        }
      >(tx, `select ${CONVERSATION_COLUMNS} ${CONVERSATION_FROM} where c.id = $1`, [id]),
      "Conversation",
    );
    const role = await requireMember(tx, conversation.organisationId);
    return { conversation, role };
  }

  app.get("/conversations/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const { conversation, role } = await loadConversation(tx, id);
        const totals = await one(
          tx,
          `select count(*)::int as message_count, coalesce(sum(input_tokens), 0)::int as input_tokens,
             coalesce(sum(output_tokens), 0)::int as output_tokens, coalesce(sum(cost_usd), 0)::float8 as cost_usd,
             bool_or(status = 'streaming') as streaming
           from public.ai_messages where conversation_id = $1`,
          [id],
        );
        return {
          ...conversation,
          ...totals,
          canPost: conversation.isOwner && can(role, "ai.chat") && !conversation.archivedAt,
        };
      }),
    );
  });

  app.patch("/conversations/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateConversationSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const { conversation } = await loadConversation(tx, id);
        if (!conversation.isOwner)
          throw forbidden("Only the person who started this conversation can change it.");
        if (input.modelId) await usableModel(tx, conversation.organisationId, input.modelId);
        if (input.environmentId) {
          found(
            await one(
              tx,
              "select id from public.project_environments where id = $1 and project_id = $2",
              [input.environmentId, conversation.projectId],
            ),
            "Environment",
          );
        }
        const { archived, ...rest } = input;
        const { clause, values } = updateSet(
          rest,
          ["title", "modelId", "visibility", "environmentId", "toolsEnabled", "knowledgeEnabled"],
          2,
        );
        const archive =
          archived === undefined
            ? ""
            : archived
              ? "archived_at = coalesce(archived_at, now())"
              : "archived_at = null";
        const set = [clause, archive].filter(Boolean).join(", ");
        await tx.query(`update public.ai_conversations set ${set} where id = $1`, [id, ...values]);
        return one(tx, `select ${CONVERSATION_COLUMNS} ${CONVERSATION_FROM} where c.id = $1`, [id]);
      }),
    );
  });

  app.delete("/conversations/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const { conversation } = await loadConversation(tx, id);
        if (!conversation.isOwner)
          throw forbidden("Only the person who started this conversation can delete it.");
        if (running.has(id))
          throw new HttpError(409, "CONFLICT", "Stop the reply in progress first.");
        await tx.query("delete from public.ai_conversations where id = $1", [id]);
        return { id, deleted: true };
      }),
    );
  });

  app.get("/conversations/:id/messages", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadConversation(tx, id);
        const [messages, attachments, toolCalls, sources] = await Promise.all([
          many(
            tx,
            `select id, role, content, parts, status, stop_reason, error_code, error_message, model_name,
               provider_kind, input_tokens, output_tokens, cost_usd::float8 as cost_usd, created_at, completed_at
             from public.ai_messages where conversation_id = $1 order by seq`,
            [id],
          ),
          many(
            tx,
            `select a.id, a.message_id, a.file_name, a.media_type, a.size_bytes
             from public.ai_message_attachments a join public.ai_messages m on m.id = a.message_id
             where m.conversation_id = $1 order by a.created_at`,
            [id],
          ),
          many(
            tx,
            `select id, message_id, provider_call_id, tool_name, tool_id, execution_id, approval_id, status,
               decision_code, summary, arguments, duration_ms, created_at
             from public.ai_tool_calls where conversation_id = $1 order by created_at`,
            [id],
          ),
          // Citations are resolved under RLS now: deleted, replaced or hidden sources show as unavailable.
          many(
            tx,
            `select s.message_id, s.ordinal as n, s.document_id, d.title as document_title, s.version_number,
               k.heading, k.page, (k.id is not null) as available
             from public.ai_message_sources s
             left join public.knowledge_chunks k on k.id = s.chunk_id
             left join public.knowledge_documents d on d.id = s.document_id
             where s.conversation_id = $1 order by s.created_at, s.ordinal`,
            [id],
          ),
        ]);
        return { messages, attachments, toolCalls, sources };
      }),
    );
  });

  /** Sends a message and streams the reply as server-sent events. */
  app.post("/conversations/:id/messages", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = sendMessageSchema.parse(request.body);
    if (running.has(id))
      throw new HttpError(
        409,
        "CONFLICT",
        "A reply is already being written in this conversation.",
      );
    const turn = await prepareTurn(ai, {
      caller: callerOf(request),
      conversationId: id,
      text: input.text,
      attachments: input.attachments,
    });

    const controller = new AbortController();
    running.set(id, controller);
    const timeout = setTimeout(() => controller.abort(), MAX_TURN_MS);
    const raw = reply.raw;
    raw.on("close", () => {
      if (!raw.writableEnded) controller.abort();
    });
    reply.hijack();
    raw.writeHead(200, {
      ...(reply.getHeaders() as Record<string, string>),
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    const send = (chunk: string) => {
      if (!raw.writableEnded && !raw.destroyed) raw.write(chunk);
    };
    const heartbeat = setInterval(() => send(": keep-alive\n\n"), 15_000);
    try {
      for await (const event of executeTurn(ai, turn, controller.signal)) {
        send(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      }
    } finally {
      clearInterval(heartbeat);
      clearTimeout(timeout);
      running.delete(id);
      if (!raw.writableEnded) raw.end();
    }
  });

  app.post("/conversations/:id/cancel", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const { conversation } = await loadConversation(tx, id);
        if (!conversation.isOwner)
          throw forbidden("Only the person who started this conversation can stop it.");
        const controller = running.get(id);
        if (controller) {
          controller.abort();
          return { cancelled: true };
        }
        // No turn in this process: close out an orphaned one (e.g. after a restart).
        const { rows } = await tx.query(
          `update public.ai_messages set status = 'cancelled', error_message = 'Stopped.', completed_at = now()
           where conversation_id = $1 and status = 'streaming' returning id`,
          [id],
        );
        return { cancelled: rows.length > 0 };
      }),
    );
  });

  // ───────────────────────────── Usage and limits ─────────────────────────────

  app.get("/usage", async (request) => {
    const query = usageQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const role = await requireMember(tx, query.organisationId);
        const org = await one<{ spend: number }>(
          tx,
          "select private.ai_org_month_spend($1)::float8 as spend",
          [query.organisationId],
        );
        const projects = await many(
          tx,
          `select s.project_id, p.name as project_name, s.spend::float8 as spend
           from private.ai_month_spend_by_project($1) s join public.projects p on p.id = s.project_id
           where $2::uuid is null or s.project_id = $2 order by s.spend desc`,
          [query.organisationId, query.projectId ?? null],
        );
        // Rows the caller may see (own usage; whole organisation for admins; managers: their projects).
        const byModel = await many(
          tx,
          `select provider_kind, model_name, count(*)::int as calls, sum(input_tokens)::int as input_tokens,
             sum(output_tokens)::int as output_tokens, sum(cache_read_tokens)::int as cache_read_tokens,
             sum(cost_usd)::float8 as cost_usd
           from public.ai_usage
           where organisation_id = $1 and created_at >= date_trunc('month', now())
             and ($2::uuid is null or project_id = $2)
           group by provider_kind, model_name order by cost_usd desc`,
          [query.organisationId, query.projectId ?? null],
        );
        // Expenditure breakdowns (ZION-103) over the same visible rows.
        const since =
          "u.organisation_id = $1 and u.created_at >= date_trunc('month', now()) and ($2::uuid is null or u.project_id = $2)";
        const scopeArgs = [query.organisationId, query.projectId ?? null];
        const [byClient, byPurpose, byUser, byAgent, daily] = await Promise.all([
          many(
            tx,
            `select c.id as client_id, c.name as client_name, sum(u.cost_usd)::float8 as cost_usd, count(*)::int as calls
             from public.ai_usage u join public.projects p on p.id = u.project_id join public.clients c on c.id = p.client_id
             where ${since} group by c.id, c.name order by cost_usd desc`,
            scopeArgs,
          ),
          many(
            tx,
            `select u.purpose, sum(u.cost_usd)::float8 as cost_usd, count(*)::int as calls from public.ai_usage u
             where ${since} group by u.purpose order by cost_usd desc`,
            scopeArgs,
          ),
          many(
            tx,
            `select u.user_id, coalesce(pr.full_name, pr.email, 'Former member') as user_name,
               sum(u.cost_usd)::float8 as cost_usd, count(*)::int as calls
             from public.ai_usage u left join public.profiles pr on pr.id = u.user_id
             where ${since} group by u.user_id, pr.full_name, pr.email order by cost_usd desc limit 20`,
            scopeArgs,
          ),
          many(
            tx,
            `select a.id as agent_id, a.name as agent_name, sum(u.cost_usd)::float8 as cost_usd, count(distinct r.id)::int as runs
             from public.ai_usage u join public.agent_runs r on r.id = u.agent_run_id join public.agents a on a.id = r.agent_id
             where ${since} group by a.id, a.name order by cost_usd desc limit 20`,
            scopeArgs,
          ),
          many(
            tx,
            `select to_char(date_trunc('day', u.created_at at time zone 'UTC'), 'YYYY-MM-DD') as day,
               sum(u.cost_usd)::float8 as cost_usd from public.ai_usage u
             where ${since} group by 1 order by 1`,
            scopeArgs,
          ),
        ]);
        // With a project (the web app's working scope, D-075): the caller's own spend in it, and
        // only the limits that apply to it (the organisation's and the project's).
        const mine = await one<{ spend: number }>(
          tx,
          `select coalesce(sum(cost_usd), 0)::float8 as spend from public.ai_usage
           where organisation_id = $1 and user_id = auth.uid() and created_at >= date_trunc('month', now())
             and ($2::uuid is null or project_id = $2)`,
          scopeArgs,
        );
        const limits = await many(
          tx,
          `select l.id, l.project_id, p.name as project_name, l.monthly_cost_usd::float8 as monthly_cost_usd,
             l.warn_percent, l.updated_at
           from public.usage_limits l left join public.projects p on p.id = l.project_id
           where l.organisation_id = $1 and ($2::uuid is null or l.project_id is null or l.project_id = $2)
           order by l.project_id nulls first, p.name`,
          scopeArgs,
        );
        return {
          monthStart: new Date(
            Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1),
          ).toISOString(),
          organisationSpend: org?.spend ?? 0,
          mySpend: mine?.spend ?? 0,
          projects,
          byModel,
          byClient,
          byPurpose,
          byUser,
          byAgent,
          daily,
          limits,
          scope: can(role, "credentials.manage")
            ? "organisation"
            : role === "manager"
              ? "projects"
              : "self",
          canManageLimits: can(role, "credentials.manage"),
        };
      }),
    );
  });

  app.put("/usage-limits", async (request) => {
    const input = usageLimitSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const role = await requireMember(tx, input.organisationId);
        requirePermission(role, "credentials.manage");
        if (input.projectId) {
          found(
            await one(tx, "select id from public.projects where id = $1 and organisation_id = $2", [
              input.projectId,
              input.organisationId,
            ]),
            "Project",
          );
        }
        return one(
          tx,
          `insert into public.usage_limits (organisation_id, project_id, monthly_cost_usd, warn_percent, created_by)
           values ($1, $2, $3, $4, auth.uid())
           on conflict (organisation_id, project_id) do update
             set monthly_cost_usd = excluded.monthly_cost_usd, warn_percent = excluded.warn_percent
           returning id, project_id, monthly_cost_usd::float8 as monthly_cost_usd, warn_percent`,
          [input.organisationId, input.projectId, input.monthlyCostUsd, input.warnPercent],
        );
      }),
    );
  });

  app.delete("/usage-limits/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const limit = found(
          await one<{ organisationId: string }>(
            tx,
            "select organisation_id from public.usage_limits where id = $1",
            [id],
          ),
          "Limit",
        );
        const role = await requireMember(tx, limit.organisationId);
        requirePermission(role, "credentials.manage");
        await tx.query("delete from public.usage_limits where id = $1", [id]);
        return { id, deleted: true };
      }),
    );
  });
}
