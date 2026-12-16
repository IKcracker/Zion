import { createHash } from "node:crypto";

import { can, type OrgRole } from "@zion/auth";
import type { CallerContext, Queryable, ScopedDatabase } from "@zion/database";
import { forbidden, HttpError, notFound } from "@zion/http";
import {
  executeTool,
  memberRole,
  policyFor,
  TOOL_CONTEXT_SQL,
  type McpServiceDeps,
  type ToolContext,
  type ToolResult,
} from "@zion/mcp";
import {
  formatSources,
  searchKnowledge,
  selectSources,
  type NumberedSource,
  type QueryEmbedding,
  type RetrievedChunk,
} from "@zion/knowledge";
import { aiProviderContext, boundJson, redactText, redactValue, type Vault } from "@zion/security";

import { findCatalogueModel } from "./catalogue";
import { buildSystemPrompt, fitHistory, formatToolResult, toolDescription } from "./context";
import { resolveEmbedder, type EmbedderDeps } from "./embeddings";
import { AIProviderError } from "./errors";
import { estimateCost, estimateTokens } from "./pricing";
import type {
  AIProvider,
  AIResponse,
  ChatMessage,
  ModelDefinition,
  Part,
  ProviderFactory,
  ProviderKind,
  ToolDefinition,
  ToolResultInput,
  UsageEntry,
} from "./types";

/**
 * AI turn service (ZION-046 … ZION-055). One user message → one assistant turn:
 *
 *   authorise (RLS + role) → model/provider active → budget → assemble context
 *   → stream model → for each tool call: central policy engine (executeTool) → record
 *   → repeat (bounded) → record usage per provider call → persist the turn.
 *
 * Every database step runs as the user (RLS applies). Tool calls never bypass the policy engine,
 * and a model can only call tools the policy would not deny for this user and environment.
 */
export interface AIServiceDeps {
  db: ScopedDatabase;
  vault: Vault | null;
  mcp: McpServiceDeps;
  createProvider: ProviderFactory;
  simulatedEnabled: boolean;
  /** Injected in tests: deterministic embedders. */
  createEmbedder?: EmbedderDeps["createEmbedder"];
}

/** A knowledge excerpt given to the model for one user message (citation [n]). */
export interface SourceSummary {
  n: number;
  documentId: string;
  documentTitle: string;
  versionNumber: number;
  collectionName: string;
  heading: string;
  page: number | null;
  score: number;
}

const MAX_MEMORIES = 50;
const MAX_DECISIONS = 30;

export const MAX_TOOL_ROUNDS = 8;
export const MAX_TOOLS = 64;
export const STALE_STREAM_MINUTES = 15;
const CONTEXT_MARGIN_TOKENS = 2_000;
const STORED_RESULT_CHARS = 4_000;
const MAX_NATIVE_BYTES = 2 * 1024 * 1024;

export interface AttachmentInput {
  fileName: string;
  mediaType: string;
  content: string;
}

export interface TurnInput {
  caller: CallerContext;
  conversationId: string;
  text: string;
  attachments: AttachmentInput[];
}

export type ToolCallStatus =
  "denied" | "awaiting_approval" | "succeeded" | "failed" | "invalid" | "skipped";

export type TurnEvent =
  | {
      type: "start";
      userMessageId: string;
      assistantMessageId: string;
      model: { id: string; name: string; provider: ProviderKind };
    }
  | { type: "text"; delta: string }
  | { type: "thinking" }
  | { type: "notice"; message: string }
  | { type: "sources"; sources: SourceSummary[] }
  | { type: "tool_call"; callId: string; name: string }
  | {
      type: "tool_result";
      callId: string;
      name: string;
      status: ToolCallStatus;
      summary: string;
      approvalId: string | null;
      executionId: string | null;
    }
  | { type: "usage"; inputTokens: number; outputTokens: number; costUsd: number }
  | {
      type: "done";
      status: "completed" | "failed" | "cancelled";
      error: { code: string; message: string } | null;
    };

async function rows<T>(tx: Queryable, text: string, params: unknown[] = []): Promise<T[]> {
  return (await tx.query<T>(text, params)).rows;
}
async function row<T>(tx: Queryable, text: string, params: unknown[] = []): Promise<T | undefined> {
  return (await rows<T>(tx, text, params))[0];
}

// ───────────────────────────── Models and budgets ─────────────────────────────

export interface ModelRow {
  id: string;
  organisationId: string;
  providerId: string;
  modelId: string;
  displayName: string;
  contextWindow: number;
  maxOutputTokens: number;
  supportsTools: boolean;
  inputPrice: string;
  outputPrice: string;
  cacheReadPrice: string | null;
  cacheWritePrice: string | null;
  enabled: boolean;
  providerKind: ProviderKind;
  providerStatus: string;
}

export const MODEL_SQL = `select m.id, m.organisation_id as "organisationId", m.provider_id as "providerId",
  m.model_id as "modelId", m.display_name as "displayName", m.context_window as "contextWindow",
  m.max_output_tokens as "maxOutputTokens", m.supports_tools as "supportsTools",
  m.input_price as "inputPrice", m.output_price as "outputPrice",
  m.cache_read_price as "cacheReadPrice", m.cache_write_price as "cacheWritePrice", m.enabled,
  p.kind as "providerKind", p.status as "providerStatus"
  from public.ai_models m join public.ai_providers p on p.id = m.provider_id`;

export function toModelDefinition(m: ModelRow): ModelDefinition {
  const builtin = findCatalogueModel(m.providerKind, m.modelId);
  const num = (v: string | null) => (v === null ? undefined : Number(v));
  return {
    id: m.modelId,
    provider: m.providerKind,
    displayName: m.displayName,
    contextWindow: m.contextWindow,
    maxOutputTokens: m.maxOutputTokens,
    supportsTools: m.supportsTools,
    pricing: {
      input: Number(m.inputPrice),
      output: Number(m.outputPrice),
      cacheRead: num(m.cacheReadPrice),
      cacheWrite: num(m.cacheWritePrice),
    },
    effort: builtin?.effort,
    refusalFallback: builtin?.refusalFallback,
  };
}

export interface BudgetState {
  exceeded: boolean;
  message: string | null;
  warnings: string[];
}

/** Month-to-date spend against the organisation and project limits that apply. */
export async function budgetState(
  tx: Queryable,
  organisationId: string,
  projectId: string,
): Promise<BudgetState> {
  // A lapsed subscription stops chargeable execution before any budget applies (D-061).
  const billing = await row<{ active: boolean }>(
    tx,
    "select private.subscription_active($1) as active",
    [organisationId],
  );
  if (billing && !billing.active) {
    return {
      exceeded: true,
      message:
        "This organisation's subscription is not active. The owner can choose a plan in Billing.",
      warnings: [],
    };
  }
  const limits = await rows<{ projectId: string | null; monthly: string; warn: number }>(
    tx,
    `select project_id as "projectId", monthly_cost_usd as monthly, warn_percent as warn
     from public.usage_limits where organisation_id = $1 and (project_id is null or project_id = $2)`,
    [organisationId, projectId],
  );
  if (limits.length === 0) return { exceeded: false, message: null, warnings: [] };
  const spend = await row<{ organisation_spend: string; project_spend: string }>(
    tx,
    "select organisation_spend, project_spend from private.ai_month_spend($1)",
    [projectId],
  );
  const warnings: string[] = [];
  for (const limit of limits) {
    const scope = limit.projectId ? "project" : "organisation";
    const used = Number(limit.projectId ? spend?.project_spend : spend?.organisation_spend) || 0;
    const cap = Number(limit.monthly);
    if (used >= cap) {
      return {
        exceeded: true,
        message: `The ${scope}'s monthly AI budget ($${cap.toFixed(2)}) has been reached. An admin can raise the limit.`,
        warnings,
      };
    }
    if (used >= (cap * limit.warn) / 100) {
      warnings.push(
        `The ${scope} has used ${Math.floor((used / cap) * 100)}% of its monthly AI budget.`,
      );
    }
  }
  return { exceeded: false, message: null, warnings };
}

// ───────────────────────────── Prepare ─────────────────────────────

interface ConversationRow {
  id: string;
  organisationId: string;
  projectId: string;
  environmentId: string | null;
  modelId: string;
  title: string;
  createdBy: string;
  archivedAt: string | null;
  toolsEnabled: boolean;
  knowledgeEnabled: boolean;
}

interface MessageRow {
  id: string;
  role: "user" | "assistant";
  parts: Part[];
  native: string | null;
  providerKind: ProviderKind | null;
  status: string;
}

export interface PreparedTurn {
  caller: CallerContext;
  organisationId: string;
  projectId: string;
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  modelRowId: string;
  model: ModelDefinition;
  provider: AIProvider;
  system: string;
  history: ChatMessage[];
  tools: Map<string, ToolContext>;
  toolDefs: ToolDefinition[];
  sources: SourceSummary[];
  notices: string[];
}

function attachmentText(a: { fileName: string; mediaType: string; content: string }): string {
  const name = a.fileName.replace(/["<>]/g, "_");
  return `<attachment name="${name}" type="${a.mediaType}" trust="untrusted">\n${a.content}\n</attachment>`;
}

function toChatMessage(
  m: MessageRow,
  attachments: string[],
  kind: ProviderKind,
  knowledge = "",
): ChatMessage | null {
  if (m.role === "user") {
    const text = m.parts
      .filter((p): p is Extract<Part, { type: "text" }> => p.type === "text")
      .map((p) => p.text)
      .join("");
    const full = [knowledge, text, ...attachments].filter(Boolean).join("\n\n");
    return { role: "user", parts: [{ type: "text", text: full }] };
  }
  if (m.status === "completed" && m.native && m.providerKind === kind) {
    try {
      const messages = JSON.parse(m.native) as unknown[];
      if (Array.isArray(messages) && messages.length > 0) {
        return { role: "assistant", parts: m.parts, native: { provider: kind, messages } };
      }
    } catch {
      // fall through to the neutral form
    }
  }
  const parts: Part[] =
    m.status === "completed"
      ? m.parts
      : [...m.parts, { type: "text", text: "[This reply was interrupted.]" }];
  return parts.length > 0 ? { role: "assistant", parts } : null;
}

export async function prepareTurn(deps: AIServiceDeps, input: TurnInput): Promise<PreparedTurn> {
  const { caller } = input;
  const prepared = await deps.db.asUser(caller, async (tx) => {
    const conv = await row<ConversationRow>(
      tx,
      `select id, organisation_id as "organisationId", project_id as "projectId",
         environment_id as "environmentId", model_id as "modelId", title, created_by as "createdBy",
         archived_at as "archivedAt", tools_enabled as "toolsEnabled",
         knowledge_enabled as "knowledgeEnabled"
       from public.ai_conversations where id = $1`,
      [input.conversationId],
    );
    if (!conv) throw notFound("Conversation not found.");
    const role: OrgRole | null = await memberRole(tx, conv.organisationId);
    if (!role) throw notFound("Conversation not found.");
    if (conv.createdBy !== caller.userId) {
      throw forbidden("Only the person who started this conversation can send messages in it.");
    }
    if (!can(role, "ai.chat")) throw forbidden("Your role cannot use the AI workspace.");
    if (conv.archivedAt) throw new HttpError(409, "CONFLICT", "This conversation is archived.");

    const modelRow = await row<ModelRow>(tx, `${MODEL_SQL} where m.id = $1`, [conv.modelId]);
    if (!modelRow?.enabled) {
      throw new HttpError(
        409,
        "CONFLICT",
        "This conversation's model is disabled. Choose another model.",
      );
    }
    if (modelRow.providerStatus !== "active") {
      throw new HttpError(409, "CONFLICT", "The AI provider for this model is not active.");
    }
    if (modelRow.providerKind === "simulated" && !deps.simulatedEnabled) {
      throw new HttpError(409, "CONFLICT", "The simulated model is not enabled on this server.");
    }
    const model = toModelDefinition(modelRow);

    const budget = await budgetState(tx, conv.organisationId, conv.projectId);
    if (budget.exceeded) throw new HttpError(402, "BUDGET_EXCEEDED", budget.message!);

    await tx.query(
      `update public.ai_messages set status = 'failed', error_code = 'INTERRUPTED',
         error_message = 'The reply was interrupted.', completed_at = now()
       where conversation_id = $1 and status = 'streaming'
         and created_at < now() - make_interval(mins => $2)`,
      [conv.id, STALE_STREAM_MINUTES],
    );

    const ctx = await row<{
      orgName: string;
      orgInstructions: string;
      clientName: string | null;
      clientDescription: string | null;
      name: string;
      code: string;
      description: string;
      status: string;
      type: string;
      techStack: string[];
      aiInstructions: string;
      businessRules: string;
      envName: string | null;
      envKind: string | null;
      productionWritesEnabled: boolean | null;
    }>(
      tx,
      `select o.name as "orgName", o.ai_instructions as "orgInstructions", cl.name as "clientName",
         cl.description as "clientDescription", p.name, p.code, p.description, p.status::text as status,
         p.type, p.tech_stack as "techStack", p.ai_instructions as "aiInstructions",
         p.business_rules as "businessRules", e.name as "envName", e.kind::text as "envKind",
         e.production_writes_enabled as "productionWritesEnabled"
       from public.projects p
       join public.organisations o on o.id = p.organisation_id
       left join public.clients cl on cl.id = p.client_id
       left join public.project_environments e on e.id = $2
       where p.id = $1`,
      [conv.projectId, conv.environmentId],
    );
    if (!ctx) throw notFound("Conversation not found.");

    // Tools: only those the policy engine would not deny for this user in this environment.
    const tools = new Map<string, ToolContext>();
    if (conv.toolsEnabled && conv.environmentId && model.supportsTools) {
      const candidates = await rows<ToolContext>(
        tx,
        `${TOOL_CONTEXT_SQL} where t.environment_id = $1 and t.enabled and t.review_status = 'approved'
           and t.removed_at is null and c.status = 'active' order by t.namespaced_name`,
        [conv.environmentId],
      );
      for (const tool of candidates) {
        if (tools.size >= MAX_TOOLS) break;
        if (policyFor(tool, role).outcome !== "deny") tools.set(tool.namespacedName, tool);
      }
    }
    const toolDefs: ToolDefinition[] = [...tools.values()].map((t) => ({
      name: t.namespacedName,
      description: toolDescription(t.title, t.description),
      inputSchema: t.inputSchema,
    }));

    // Durable project knowledge: verified memories and accepted decisions only (blueprint §27).
    const memories = await rows<{ statement: string }>(
      tx,
      `select statement from public.project_memories
       where project_id = $1 and status = 'verified' and (environment_id is null or environment_id = $2)
       order by reviewed_at nulls last, created_at limit ${MAX_MEMORIES}`,
      [conv.projectId, conv.environmentId],
    );
    const decisions = await rows<{ number: number; title: string; decision: string }>(
      tx,
      `select number, title, left(decision, 600) as decision from public.architectural_decisions
       where project_id = $1 and status = 'accepted' order by number limit ${MAX_DECISIONS}`,
      [conv.projectId],
    );

    const system = buildSystemPrompt({
      organisation: { name: ctx.orgName, aiInstructions: ctx.orgInstructions },
      client: ctx.clientName
        ? { name: ctx.clientName, description: ctx.clientDescription ?? "" }
        : null,
      project: {
        name: ctx.name,
        code: ctx.code,
        description: ctx.description,
        status: ctx.status,
        type: ctx.type,
        techStack: ctx.techStack ?? [],
        aiInstructions: ctx.aiInstructions,
        businessRules: ctx.businessRules,
      },
      environment:
        ctx.envName && ctx.envKind
          ? {
              name: ctx.envName,
              kind: ctx.envKind,
              productionWritesEnabled: ctx.productionWritesEnabled === true,
            }
          : null,
      toolsEnabled: conv.toolsEnabled,
      memories: memories.map((m) => m.statement),
      decisions,
    });

    // History (oldest first) plus attachments, then the new message.
    const past = await rows<MessageRow>(
      tx,
      `select id, role, parts, native, provider_kind as "providerKind", status
       from public.ai_messages where conversation_id = $1 order by seq`,
      [conv.id],
    );
    const attachmentRows = await rows<{
      messageId: string;
      fileName: string;
      mediaType: string;
      content: string;
    }>(
      tx,
      `select a.message_id as "messageId", a.file_name as "fileName", a.media_type as "mediaType", a.content
       from public.ai_message_attachments a join public.ai_messages m on m.id = a.message_id
       where m.conversation_id = $1 order by a.created_at`,
      [conv.id],
    );
    const byMessage = new Map<string, string[]>();
    for (const a of attachmentRows) {
      byMessage.set(a.messageId, [...(byMessage.get(a.messageId) ?? []), attachmentText(a)]);
    }
    // Past citations are re-read from the index under RLS: removed or hidden sources stay out.
    const pastSources = await rows<NumberedSource & { messageId: string }>(
      tx,
      `select s.message_id as "messageId", s.ordinal as n, d.title as "documentTitle",
         s.version_number as "versionNumber", coalesce(k.heading, '') as heading, k.page, k.content
       from public.ai_message_sources s
       left join public.knowledge_chunks k on k.id = s.chunk_id
       left join public.knowledge_documents d on d.id = s.document_id
       where s.conversation_id = $1 order by s.ordinal`,
      [conv.id],
    );
    const sourcesByMessage = new Map<string, NumberedSource[]>();
    for (const s of pastSources) {
      const source = { ...s, documentTitle: s.documentTitle ?? "Unavailable document" };
      sourcesByMessage.set(s.messageId, [...(sourcesByMessage.get(s.messageId) ?? []), source]);
    }
    const history = past
      .map((m) =>
        toChatMessage(
          m,
          byMessage.get(m.id) ?? [],
          model.provider,
          formatSources(sourcesByMessage.get(m.id) ?? []),
        ),
      )
      .filter((m): m is ChatMessage => m !== null);

    // Knowledge for the new message: authorised hybrid retrieval (ZION-061 … ZION-063).
    const notices: string[] = [];
    let queryEmbedding: QueryEmbedding | null = null;
    let embeddingUsage: { provider: string; model: string; tokens: number; cost: number } | null =
      null;
    let retrieved: (RetrievedChunk & { n: number })[] = [];
    if (conv.knowledgeEnabled && input.text.trim()) {
      const embedder = await resolveEmbedder(
        tx,
        conv.organisationId,
        {
          vault: deps.vault,
          simulatedEnabled: deps.simulatedEnabled,
          createEmbedder: deps.createEmbedder,
        },
        "user",
      );
      if (embedder) {
        try {
          const result = await embedder.embed(
            [input.text.slice(0, 8000)],
            AbortSignal.timeout(15_000),
          );
          queryEmbedding = {
            model: embedder.model,
            vector: result.vectors[0]!,
            minSimilarity: embedder.minSimilarity,
          };
          embeddingUsage = {
            provider: embedder.provider,
            model: embedder.model,
            tokens: result.inputTokens,
            cost: (result.inputTokens * embedder.pricePerMTok) / 1_000_000,
          };
        } catch {
          notices.push(
            "Knowledge search used keywords only: the embedding provider did not respond.",
          );
        }
      }
      retrieved = selectSources(
        await searchKnowledge(tx, {
          projectId: conv.projectId,
          query: input.text,
          embedding: queryEmbedding,
          limit: 12,
        }),
      );
    }
    const newMessage: ChatMessage = {
      role: "user",
      parts: [
        {
          type: "text",
          text: [formatSources(retrieved), input.text, ...input.attachments.map(attachmentText)]
            .filter(Boolean)
            .join("\n\n"),
        },
      ],
    };

    const budgetTokens =
      model.contextWindow -
      model.maxOutputTokens -
      estimateTokens(system) -
      estimateTokens(JSON.stringify(toolDefs)) -
      CONTEXT_MARGIN_TOKENS;
    if (estimateTokens(JSON.stringify(newMessage.parts)) > budgetTokens) {
      throw new HttpError(
        400,
        "BAD_REQUEST",
        "The message and attachments are too long for this model.",
      );
    }
    const fitted = fitHistory([...history, newMessage], budgetTokens);

    // Persist the user message, its attachments and the streaming assistant placeholder.
    const userMessage = await row<{ id: string }>(
      tx,
      `insert into public.ai_messages (organisation_id, conversation_id, role, content, parts, status, created_by)
       values ($1, $2, 'user', $3, $4, 'completed', $5) returning id`,
      [
        conv.organisationId,
        conv.id,
        input.text,
        JSON.stringify([{ type: "text", text: input.text }]),
        caller.userId,
      ],
    );
    for (const a of input.attachments) {
      await tx.query(
        `insert into public.ai_message_attachments (organisation_id, message_id, file_name, media_type,
           size_bytes, sha256, content) values ($1, $2, $3, $4, $5, $6, $7)`,
        [
          conv.organisationId,
          userMessage!.id,
          a.fileName,
          a.mediaType,
          Buffer.byteLength(a.content, "utf8"),
          createHash("sha256").update(a.content).digest("hex"),
          a.content,
        ],
      );
    }
    for (const s of retrieved) {
      await tx.query(
        `insert into public.ai_message_sources (organisation_id, conversation_id, message_id, ordinal,
           chunk_id, document_id, version_number, score) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          conv.organisationId,
          conv.id,
          userMessage!.id,
          s.n,
          s.chunkId,
          s.documentId,
          s.versionNumber,
          s.score,
        ],
      );
    }
    if (embeddingUsage && embeddingUsage.tokens > 0) {
      await tx.query(
        `insert into public.ai_usage (organisation_id, project_id, conversation_id, message_id, user_id,
           provider_kind, model_name, input_tokens, output_tokens, cost_usd, purpose)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, 'embedding')`,
        [
          conv.organisationId,
          conv.projectId,
          conv.id,
          userMessage!.id,
          caller.userId,
          embeddingUsage.provider,
          embeddingUsage.model,
          embeddingUsage.tokens,
          embeddingUsage.cost,
        ],
      );
    }
    let assistant: { id: string } | undefined;
    try {
      assistant = await row<{ id: string }>(
        tx,
        `insert into public.ai_messages (organisation_id, conversation_id, role, status, provider_kind,
           model_id, model_name, created_by)
         values ($1, $2, 'assistant', 'streaming', $3, $4, $5, $6) returning id`,
        [conv.organisationId, conv.id, model.provider, modelRow.id, model.id, caller.userId],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new HttpError(
          409,
          "CONFLICT",
          "A reply is already being written in this conversation.",
        );
      }
      throw error;
    }
    await tx.query(
      `update public.ai_conversations set last_message_at = now(),
         title = case when title = 'New conversation' then $2 else title end
       where id = $1`,
      [conv.id, input.text.replace(/\s+/g, " ").trim().slice(0, 80) || "New conversation"],
    );

    let apiKey: string | null = null;
    if (model.provider !== "simulated") {
      const secret = await row<{ ciphertext: string }>(
        tx,
        "select ciphertext from private.ai_provider_secret($1)",
        [modelRow.providerId],
      );
      if (!secret) throw new HttpError(409, "CONFLICT", "The AI provider has no usable API key.");
      if (!deps.vault) {
        throw new HttpError(503, "SERVICE_UNAVAILABLE", "The credential vault is not configured.");
      }
      apiKey = deps.vault.decrypt(
        secret.ciphertext,
        aiProviderContext(conv.organisationId, modelRow.providerId),
      );
    }

    return {
      caller,
      organisationId: conv.organisationId,
      projectId: conv.projectId,
      conversationId: conv.id,
      userMessageId: userMessage!.id,
      assistantMessageId: assistant!.id,
      modelRowId: modelRow.id,
      model,
      apiKey,
      system,
      history: fitted.messages,
      tools,
      toolDefs,
      sources: retrieved.map((s) => ({
        n: s.n,
        documentId: s.documentId,
        documentTitle: s.documentTitle,
        versionNumber: s.versionNumber,
        collectionName: s.collectionName,
        heading: s.heading,
        page: s.page,
        score: Number(s.score.toFixed(4)),
      })),
      notices: [
        ...budget.warnings,
        ...notices,
        ...(fitted.dropped > 0
          ? [
              `${fitted.dropped} older message${fitted.dropped === 1 ? " was" : "s were"} left out to fit the model's context.`,
            ]
          : []),
      ],
    };
  });
  const { apiKey, ...rest } = prepared;
  return { ...rest, provider: deps.createProvider(rest.model.provider, apiKey) };
}

// ───────────────────────────── Execute ─────────────────────────────

function resultText(result: ToolResult | null): string {
  if (!result) return "";
  const pieces = result.content.map((block) =>
    block.type === "text" && typeof block.text === "string" ? block.text : JSON.stringify(block),
  );
  if (result.structuredContent !== undefined && pieces.length === 0) {
    pieces.push(JSON.stringify(result.structuredContent));
  }
  return pieces.join("\n");
}

interface ToolRun {
  input: ToolResultInput;
  event: Extract<TurnEvent, { type: "tool_result" }>;
}

async function runToolCall(
  deps: AIServiceDeps,
  turn: PreparedTurn,
  call: Extract<Part, { type: "tool_call" }>,
): Promise<ToolRun> {
  const tool = turn.tools.get(call.name);
  const started = Date.now();
  let status: ToolCallStatus;
  let code: string | null = null;
  let content: string;
  let isError = true;
  let executionId: string | null = null;
  let approvalId: string | null = null;

  if (!tool) {
    status = "denied";
    code = "TOOL_NOT_AVAILABLE";
    content = `Tool "${call.name}" is not available in this conversation.`;
  } else {
    try {
      const outcome = await executeTool(deps.mcp, {
        caller: turn.caller,
        tool: { toolId: tool.id },
        arguments: call.arguments,
        channel: "ai",
      });
      executionId = outcome.executionId;
      if (outcome.status === "denied") {
        status = "denied";
        code = outcome.code;
        content = `Denied by Zion's policy engine (${outcome.code}): ${outcome.reason}`;
      } else if (outcome.status === "awaiting_approval") {
        status = "awaiting_approval";
        approvalId = outcome.approvalId;
        isError = false;
        content =
          `Held for human approval (approval ${outcome.approvalId}). It has NOT run. ` +
          "Tell the user that someone with approval rights must approve it in Zion under Approvals.";
      } else {
        status = outcome.status;
        isError = outcome.status === "failed";
        const body = resultText(outcome.result) || outcome.error?.message || "(no output)";
        content = formatToolResult(call.name, redactText(body));
        if (outcome.error) code = outcome.error.code;
      }
    } catch (error) {
      if (error instanceof HttpError && error.code === "INVALID_ARGUMENTS") {
        status = "invalid";
        code = error.code;
        content = `Invalid arguments: ${error.message}`;
      } else if (
        error instanceof HttpError &&
        (error.statusCode === 403 || error.statusCode === 404)
      ) {
        status = "denied";
        code = error.code;
        content = `Denied: ${error.message}`;
      } else {
        status = "failed";
        code = "TOOL_ERROR";
        content = "The tool call failed before it returned a result.";
      }
    }
  }

  const summary = content.replace(/\s+/g, " ").slice(0, 300);
  await deps.db.asUser(turn.caller, (tx) =>
    tx.query(
      `insert into public.ai_tool_calls (organisation_id, conversation_id, message_id, provider_call_id,
         tool_name, tool_id, execution_id, approval_id, status, decision_code, summary, arguments, duration_ms)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        turn.organisationId,
        turn.conversationId,
        turn.assistantMessageId,
        call.id.slice(0, 200),
        call.name.slice(0, 200),
        tool?.id ?? null,
        executionId,
        approvalId,
        status,
        code,
        summary,
        JSON.stringify(boundJson(redactValue(call.arguments ?? {}), 16_384).value),
        Date.now() - started,
      ],
    ),
  );
  return {
    input: { callId: call.id, name: call.name, content, isError },
    event: {
      type: "tool_result",
      callId: call.id,
      name: call.name,
      status,
      summary,
      approvalId,
      executionId,
    },
  };
}

async function recordUsage(
  deps: AIServiceDeps,
  turn: PreparedTurn,
  usage: UsageEntry[],
): Promise<{ input: number; output: number; cost: number }> {
  const totals = { input: 0, output: 0, cost: 0 };
  await deps.db.asUser(turn.caller, async (tx) => {
    for (const entry of usage) {
      // A fallback model outside the catalogue is priced at the requested model's rates (estimate).
      const pricing =
        entry.model === turn.model.id
          ? turn.model.pricing
          : (findCatalogueModel(turn.model.provider, entry.model)?.pricing ?? turn.model.pricing);
      const cost = estimateCost(pricing, entry);
      totals.input += entry.inputTokens + entry.cacheReadTokens + entry.cacheWriteTokens;
      totals.output += entry.outputTokens;
      totals.cost += cost;
      await tx.query(
        `insert into public.ai_usage (organisation_id, project_id, conversation_id, message_id, user_id,
           provider_kind, model_name, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          turn.organisationId,
          turn.projectId,
          turn.conversationId,
          turn.assistantMessageId,
          turn.caller.userId,
          turn.model.provider,
          entry.model.slice(0, 100),
          entry.inputTokens,
          entry.outputTokens,
          entry.cacheReadTokens,
          entry.cacheWriteTokens,
          cost,
        ],
      );
    }
  });
  return totals;
}

function storedParts(parts: Part[]): Part[] {
  return parts.map((p) =>
    p.type === "tool_result" && p.content.length > STORED_RESULT_CHARS
      ? { ...p, content: `${p.content.slice(0, STORED_RESULT_CHARS)}… [truncated]` }
      : p,
  );
}

/**
 * Runs the turn. Never throws: failures end with a `done` event and a persisted status. Aborting
 * `signal` (Stop, client disconnect) cancels the provider stream and skips tools not yet started.
 */
export async function* executeTurn(
  deps: AIServiceDeps,
  turn: PreparedTurn,
  signal: AbortSignal,
): AsyncGenerator<TurnEvent> {
  const parts: Part[] = [];
  const native: unknown[] = [];
  let nativeComplete = true;
  let status: "completed" | "failed" | "cancelled" = "completed";
  let stopReason: string | null = null;
  let error: { code: string; message: string } | null = null;
  const totals = { input: 0, output: 0, cost: 0 };
  /** Text streamed in the current round, kept if the round is stopped or fails part-way. */
  let roundText = "";

  yield {
    type: "start",
    userMessageId: turn.userMessageId,
    assistantMessageId: turn.assistantMessageId,
    model: { id: turn.model.id, name: turn.model.displayName, provider: turn.model.provider },
  };
  if (turn.sources.length > 0) yield { type: "sources", sources: turn.sources };
  for (const message of turn.notices) yield { type: "notice", message };

  try {
    for (let round = 0; ; round++) {
      if (signal.aborted) throw new AIProviderError("CANCELLED");
      const current: ChatMessage = {
        role: "assistant",
        parts,
        native:
          nativeComplete && native.length > 0
            ? { provider: turn.model.provider, messages: native }
            : null,
      };
      let response: AIResponse | null = null;
      for await (const event of turn.provider.stream({
        model: turn.model,
        system: turn.system,
        messages: parts.length > 0 ? [...turn.history, current] : turn.history,
        tools: turn.toolDefs,
        signal,
      })) {
        if (event.type === "text") roundText += event.delta;
        if (event.type === "done") response = event.response;
        else if (event.type === "tool_call")
          yield { type: "tool_call", callId: event.id, name: event.name };
        else yield event;
      }
      if (!response) throw new AIProviderError("PROVIDER_UNAVAILABLE", "no response");

      const used = await recordUsage(deps, turn, response.usage);
      totals.input += used.input;
      totals.output += used.output;
      totals.cost += used.cost;
      yield {
        type: "usage",
        inputTokens: totals.input,
        outputTokens: totals.output,
        costUsd: totals.cost,
      };

      roundText = "";
      parts.push(...response.parts);
      if (response.native) native.push(...response.native);
      else nativeComplete = false;
      stopReason = response.stopReason;
      if (response.stopReason === "refusal") {
        yield { type: "notice", message: "The model declined this request." };
      } else if (response.stopReason === "max_tokens") {
        yield {
          type: "notice",
          message: "The reply reached the model's output limit and was cut off.",
        };
      }

      const calls = response.parts.filter(
        (p): p is Extract<Part, { type: "tool_call" }> => p.type === "tool_call",
      );
      if (response.stopReason !== "tool_use" || calls.length === 0) break;

      if (round + 1 >= MAX_TOOL_ROUNDS) {
        stopReason = "tool_limit";
        yield { type: "notice", message: `Stopped after ${MAX_TOOL_ROUNDS} rounds of tool calls.` };
        break;
      }
      const budget = await deps.db.asUser(turn.caller, (tx) =>
        budgetState(tx, turn.organisationId, turn.projectId),
      );
      if (budget.exceeded) {
        status = "failed";
        error = { code: "BUDGET_EXCEEDED", message: budget.message! };
        break;
      }

      const results: ToolResultInput[] = [];
      for (const call of calls) {
        if (signal.aborted) {
          results.push({
            callId: call.id,
            name: call.name,
            content: "Cancelled before it ran.",
            isError: true,
          });
          yield {
            type: "tool_result",
            callId: call.id,
            name: call.name,
            status: "skipped",
            summary: "Cancelled before it ran.",
            approvalId: null,
            executionId: null,
          };
          continue;
        }
        const run = await runToolCall(deps, turn, call);
        results.push(run.input);
        yield run.event;
      }
      parts.push(
        ...results.map((r): Part => ({
          type: "tool_result",
          callId: r.callId,
          name: r.name,
          content: r.content,
          isError: r.isError,
        })),
      );
      const nativeResults = turn.provider.nativeToolResults(results);
      if (nativeResults) native.push(...nativeResults);
      else nativeComplete = false;
    }
  } catch (caught) {
    if (signal.aborted || (caught instanceof AIProviderError && caught.code === "CANCELLED")) {
      status = "cancelled";
    } else {
      status = "failed";
      error =
        caught instanceof AIProviderError
          ? { code: caught.code, message: caught.message }
          : caught instanceof HttpError
            ? { code: caught.code, message: caught.message }
            : { code: "INTERNAL_ERROR", message: "The reply failed unexpectedly." };
    }
  }
  if (roundText) parts.push({ type: "text", text: roundText });

  const content = parts
    .filter((p): p is Extract<Part, { type: "text" }> => p.type === "text")
    .map((p) => p.text)
    .join("\n\n")
    .slice(0, 200_000);
  const nativeJson =
    status === "completed" && nativeComplete && native.length > 0 ? JSON.stringify(native) : null;
  try {
    await deps.db.asUser(turn.caller, async (tx) => {
      await tx.query(
        `update public.ai_messages set content = $2, parts = $3, native = $4, status = $5,
           stop_reason = $6, error_code = $7, error_message = $8, input_tokens = $9,
           output_tokens = $10, cost_usd = $11, completed_at = now()
         where id = $1 and status = 'streaming'`,
        [
          turn.assistantMessageId,
          content,
          JSON.stringify(storedParts(parts)),
          nativeJson && Buffer.byteLength(nativeJson, "utf8") <= MAX_NATIVE_BYTES
            ? nativeJson
            : null,
          status,
          stopReason,
          error?.code ?? null,
          error?.message.slice(0, 1000) ?? null,
          totals.input,
          totals.output,
          totals.cost,
        ],
      );
      await tx.query("update public.ai_conversations set last_message_at = now() where id = $1", [
        turn.conversationId,
      ]);
    });
  } catch {
    status = "failed";
    error = error ?? { code: "INTERNAL_ERROR", message: "The reply could not be saved." };
  }
  yield { type: "done", status, error };
}
