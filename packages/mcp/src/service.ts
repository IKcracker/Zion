import type { OrgRole } from "@zion/auth";
import type { CallerContext, Queryable, ScopedDatabase } from "@zion/database";
import { forbidden, HttpError, notFound } from "@zion/http";
import {
  argumentsHash,
  boundJson,
  canApprove,
  credentialContext,
  evaluateToolPolicy,
  POLICY_VERSION,
  RISK_LEVELS,
  redactValue,
  sha256Hex,
  VaultError,
  type GuardedFetch,
  type OperationType,
  type PolicyDecision,
  type PolicyMode,
  type ReviewStatus,
  type RiskLevel,
  type Vault,
} from "@zion/security";
import { ArgumentsError, validateArguments } from "./arguments";
import { classifyTool, namespaceTools, toolSchemaHash } from "./classify";
import {
  callRemoteTool,
  discoverServer,
  probeServer,
  toRemoteError,
  type CallToolResult,
  type RemoteEndpoint,
  type ServerProbe,
} from "./remote";

/**
 * MCP service (ZION-029 … ZION-038): connection tests, discovery, the execution lifecycle and
 * approvals. Shared by the REST API and the MCP gateway so both channels follow one path:
 *
 *   authenticate → resolve tool through RLS → caller's role → validate arguments → policy
 *   → rate limit → (approval | execute with server-side credentials) → sanitise → log.
 *
 * Every database step runs as the caller (`db.asUser`), so RLS applies on top of the explicit
 * checks. Network calls run outside transactions.
 */
export interface McpServiceDeps {
  db: ScopedDatabase;
  /** null when ZION_VAULT_KEYS is not configured: credentialed connections answer 503. */
  vault: Vault | null;
  fetch: GuardedFetch;
}

export const APPROVAL_TTL_HOURS = 24;
const RESULT_STORE_BYTES = 64 * 1024;
const RESULT_RETURN_BYTES = 512 * 1024;
const MAX_TOOL_DEFINITION_BYTES = 100 * 1024;

async function rows<T>(tx: Queryable, text: string, params: unknown[] = []): Promise<T[]> {
  return (await tx.query<T>(text, params)).rows;
}
async function row<T>(tx: Queryable, text: string, params: unknown[] = []): Promise<T | undefined> {
  return (await rows<T>(tx, text, params))[0];
}

export async function memberRole(tx: Queryable, organisationId: string): Promise<OrgRole | null> {
  const r = await row<{ role: OrgRole | null }>(tx, "select private.member_role($1) as role", [
    organisationId,
  ]);
  return r?.role ?? null;
}

async function requireRole(tx: Queryable, organisationId: string): Promise<OrgRole> {
  const role = await memberRole(tx, organisationId);
  if (!role) throw notFound("Organisation not found.");
  return role;
}

/** Maps remote failures to API errors. Messages are already user-safe. */
export function remoteHttpError(error: unknown): HttpError {
  const remote = toRemoteError(error);
  if (remote.code === "EGRESS_BLOCKED") return new HttpError(400, "EGRESS_BLOCKED", remote.message);
  if (remote.code === "MCP_TIMEOUT") {
    return new HttpError(504, "MCP_TIMEOUT", remote.message, { retryable: true });
  }
  return new HttpError(502, "MCP_CONNECTION_FAILED", remote.message, { retryable: true });
}

// ───────────────────────────── Credentials ─────────────────────────────

interface ConnectionRef {
  id: string;
  url: string;
  authType: "none" | "bearer" | "api_key";
  timeoutMs: number;
}

/** Builds upstream auth headers from the encrypted credential. Plaintext never leaves this call. */
export async function resolveEndpoint(
  tx: Queryable,
  vault: Vault | null,
  connection: ConnectionRef,
): Promise<RemoteEndpoint> {
  const base = { url: connection.url, timeoutMs: connection.timeoutMs };
  if (connection.authType === "none") return { ...base, headers: {} };
  if (!vault) {
    throw new HttpError(503, "SERVICE_UNAVAILABLE", "The credential vault is not configured.");
  }
  const secret = await row<{
    credential_id: string;
    organisation_id: string;
    kind: "bearer" | "api_key";
    header_name: string | null;
    ciphertext: string;
  }>(tx, "select * from private.connection_secret($1)", [connection.id]);
  if (!secret) {
    throw new HttpError(409, "CONFLICT", "The connection has no stored credential. Add one first.");
  }
  let value: string;
  try {
    value = vault.decrypt(
      secret.ciphertext,
      credentialContext(secret.organisation_id, secret.credential_id),
    );
  } catch (error) {
    if (error instanceof VaultError) {
      throw new HttpError(503, "SERVICE_UNAVAILABLE", "The stored credential cannot be used.");
    }
    throw error;
  }
  const headers: Record<string, string> =
    secret.kind === "bearer"
      ? { authorization: `Bearer ${value}` }
      : { [(secret.header_name ?? "x-api-key").toLowerCase()]: value };
  return { ...base, headers };
}

// ───────────────────────────── Tool context and policy ─────────────────────────────

export interface ToolContext {
  id: string;
  organisationId: string;
  projectId: string;
  environmentId: string;
  connectionId: string;
  name: string;
  namespacedName: string;
  title: string | null;
  description: string | null;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, unknown> | null;
  schemaHash: string;
  version: number;
  riskLevel: RiskLevel;
  operationType: OperationType;
  approvalRequired: boolean;
  policyMode: PolicyMode;
  reviewStatus: ReviewStatus;
  enabled: boolean;
  removedAt: string | null;
  connectionStatus: string;
  connectionName: string;
  url: string;
  authType: "none" | "bearer" | "api_key";
  timeoutMs: number;
  rateLimitPerMinute: number;
  environmentKind: string;
  productionWritesEnabled: boolean;
}

export const TOOL_CONTEXT_SQL = `select t.id, t.organisation_id as "organisationId", t.project_id as "projectId",
  t.environment_id as "environmentId", t.connection_id as "connectionId", t.name,
  t.namespaced_name as "namespacedName", t.title, t.description, t.input_schema as "inputSchema",
  t.annotations, t.schema_hash as "schemaHash", t.version, t.risk_level as "riskLevel",
  t.operation_type as "operationType", t.approval_required as "approvalRequired",
  t.policy_mode as "policyMode", t.review_status as "reviewStatus", t.enabled,
  t.removed_at as "removedAt", c.status as "connectionStatus", c.name as "connectionName", c.url,
  c.auth_type as "authType", c.timeout_ms as "timeoutMs", c.rate_limit_per_minute as "rateLimitPerMinute",
  e.kind as "environmentKind", e.production_writes_enabled as "productionWritesEnabled"
  from public.mcp_tools t
  join public.mcp_connections c on c.id = t.connection_id
  join public.project_environments e on e.id = t.environment_id`;

export type ToolSelector = { toolId: string } | { environmentId: string; namespacedName: string };

export async function loadToolContext(tx: Queryable, selector: ToolSelector): Promise<ToolContext> {
  const tool =
    "toolId" in selector
      ? await row<ToolContext>(tx, `${TOOL_CONTEXT_SQL} where t.id = $1`, [selector.toolId])
      : await row<ToolContext>(
          tx,
          `${TOOL_CONTEXT_SQL} where t.environment_id = $1 and t.namespaced_name = $2`,
          [selector.environmentId, selector.namespacedName],
        );
  if (!tool) throw notFound("Tool not found.");
  return tool;
}

export function policyFor(
  ctx: ToolContext,
  role: OrgRole,
  scopes?: readonly string[],
): PolicyDecision {
  return evaluateToolPolicy({
    role,
    environment: {
      kind: ctx.environmentKind,
      productionWritesEnabled: ctx.productionWritesEnabled,
    },
    connectionStatus: ctx.connectionStatus,
    tool: {
      enabled: ctx.enabled,
      reviewStatus: ctx.reviewStatus,
      removed: ctx.removedAt !== null,
      riskLevel: ctx.riskLevel,
      operationType: ctx.operationType,
      approvalRequired: ctx.approvalRequired,
      policyMode: ctx.policyMode,
    },
    scopes,
  });
}

// ───────────────────────────── Results ─────────────────────────────

export interface ToolResult {
  content: Record<string, unknown>[];
  structuredContent?: unknown;
  isError: boolean;
  truncated: boolean;
}

const CONTENT_TYPES = new Set(["text", "image", "audio", "resource_link", "resource"]);

/** Keeps known content blocks, drops upstream `_meta`, bounds size. Content stays untrusted data. */
export function sanitiseResult(result: CallToolResult): ToolResult {
  const blocks: unknown[] = Array.isArray(result.content) ? result.content : [];
  const content = blocks
    .filter((b): b is Record<string, unknown> =>
      Boolean(
        b && typeof b === "object" && CONTENT_TYPES.has(String((b as { type?: unknown }).type)),
      ),
    )
    .map((b) => Object.fromEntries(Object.entries(b).filter(([key]) => key !== "_meta")));
  const out: ToolResult = {
    content,
    ...(result.structuredContent !== undefined
      ? { structuredContent: result.structuredContent }
      : {}),
    isError: result.isError === true,
    truncated: false,
  };
  if (Buffer.byteLength(JSON.stringify(out), "utf8") <= RESULT_RETURN_BYTES) return out;
  const text = content
    .map((b) => (typeof b.text === "string" ? b.text : ""))
    .join("\n")
    .slice(0, RESULT_RETURN_BYTES / 2);
  return { content: [{ type: "text", text }], isError: out.isError, truncated: true };
}

// ───────────────────────────── Execution lifecycle ─────────────────────────────

export interface ExecuteRequest {
  caller: CallerContext;
  tool: ToolSelector;
  arguments: unknown;
  channel: "rest" | "gateway" | "ai" | "automation";
  /** Gateway token scopes; omitted for REST sessions. */
  scopes?: readonly string[];
  clientRegistrationId?: string;
  /** Agent or workflow run that made the call; its approval needs a second person (D-054). */
  origin?: { agentRunId?: string; workflowRunId?: string };
}

export type ExecutionOutcome =
  | { status: "denied"; executionId: string; code: string; reason: string }
  | {
      status: "awaiting_approval";
      executionId: string;
      approvalId: string;
      reason: string;
      expiresAt: string;
    }
  | {
      status: "succeeded" | "failed";
      executionId: string;
      result: ToolResult | null;
      error: { code: string; message: string } | null;
      durationMs: number;
    };

type Prepared =
  | { kind: "done"; outcome: ExecutionOutcome }
  | {
      kind: "call";
      executionId: string;
      endpoint: RemoteEndpoint;
      upstreamName: string;
      args: Record<string, unknown>;
      approvalId: string | null;
    };

async function insertExecution(
  tx: Queryable,
  ctx: ToolContext,
  req: ExecuteRequest,
  decision: PolicyDecision,
  status: string,
  args: Record<string, unknown>,
  hash: string,
): Promise<string> {
  const r = await row<{ id: string }>(
    tx,
    `insert into public.mcp_executions (organisation_id, project_id, environment_id, connection_id,
       tool_id, tool_name, tool_version, requested_by, channel, client_registration_id, status,
       decision, decision_code, decision_reason, policy_version, arguments, arguments_hash,
       request_id, started_at, finished_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text::public.mcp_execution_status, $12,
       $13, $14, $15, $16, $17, $18, case when $11::text = 'running' then now() end,
       case when $11::text = 'denied' then now() end)
     returning id`,
    [
      ctx.organisationId,
      ctx.projectId,
      ctx.environmentId,
      ctx.connectionId,
      ctx.id,
      ctx.namespacedName,
      ctx.version,
      req.caller.userId,
      req.channel,
      req.clientRegistrationId ?? null,
      status,
      decision.outcome,
      decision.code,
      decision.reason,
      decision.policyVersion,
      JSON.stringify(redactValue(args)),
      hash,
      req.caller.requestId ?? null,
    ],
  );
  return r!.id;
}

export async function executeTool(
  deps: McpServiceDeps,
  req: ExecuteRequest,
): Promise<ExecutionOutcome> {
  const prepared = await deps.db.asUser<Prepared>(req.caller, async (tx) => {
    const ctx = await loadToolContext(tx, req.tool);
    const role = await requireRole(tx, ctx.organisationId);
    let args: Record<string, unknown>;
    try {
      args = validateArguments(ctx.schemaHash, ctx.inputSchema, req.arguments);
    } catch (error) {
      if (error instanceof ArgumentsError)
        throw new HttpError(400, "INVALID_ARGUMENTS", error.message);
      throw error;
    }
    let decision = policyFor(ctx, role, req.scopes);
    if (decision.outcome === "allow") {
      const recent = await row<{ n: number }>(
        tx,
        "select private.connection_recent_calls($1, 60) as n",
        [ctx.connectionId],
      );
      if ((recent?.n ?? 0) >= ctx.rateLimitPerMinute) {
        decision = {
          outcome: "deny",
          code: "RATE_LIMITED",
          reason: "The connection's rate limit was reached. Try again in a minute.",
          policyVersion: POLICY_VERSION,
        };
      }
    }
    const hash = argumentsHash(args);

    if (decision.outcome === "deny") {
      const executionId = await insertExecution(tx, ctx, req, decision, "denied", args, hash);
      return {
        kind: "done",
        outcome: { status: "denied", executionId, code: decision.code, reason: decision.reason },
      };
    }
    if (decision.outcome === "approval") {
      const executionId = await insertExecution(
        tx,
        ctx,
        req,
        decision,
        "awaiting_approval",
        args,
        hash,
      );
      const approval = await row<{ id: string; expiresAt: string }>(
        tx,
        `insert into public.approval_requests (organisation_id, project_id, environment_id,
           connection_id, tool_id, execution_id, requested_by, channel, client_registration_id,
           action_summary, risk_level, operation_type, arguments, arguments_hash, tool_version,
           schema_hash, policy_version, policy_code, policy_reason, expires_at, agent_run_id, workflow_run_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19,
           now() + make_interval(hours => $20), $21, $22)
         returning id, expires_at as "expiresAt"`,
        [
          ctx.organisationId,
          ctx.projectId,
          ctx.environmentId,
          ctx.connectionId,
          ctx.id,
          executionId,
          req.caller.userId,
          req.channel,
          req.clientRegistrationId ?? null,
          `${ctx.operationType} via ${ctx.namespacedName} (${ctx.connectionName})`.slice(0, 500),
          ctx.riskLevel,
          ctx.operationType,
          JSON.stringify(args),
          hash,
          ctx.version,
          ctx.schemaHash,
          decision.policyVersion,
          decision.code,
          decision.reason,
          APPROVAL_TTL_HOURS,
          req.origin?.agentRunId ?? null,
          req.origin?.workflowRunId ?? null,
        ],
      );
      return {
        kind: "done",
        outcome: {
          status: "awaiting_approval",
          executionId,
          approvalId: approval!.id,
          reason: decision.reason,
          expiresAt: new Date(approval!.expiresAt).toISOString(),
        },
      };
    }
    // Resolve the credential before recording the call, so a missing secret fails cleanly.
    const endpoint = await resolveEndpoint(tx, deps.vault, {
      id: ctx.connectionId,
      url: ctx.url,
      authType: ctx.authType,
      timeoutMs: ctx.timeoutMs,
    });
    const executionId = await insertExecution(tx, ctx, req, decision, "running", args, hash);
    return { kind: "call", executionId, endpoint, upstreamName: ctx.name, args, approvalId: null };
  });
  if (prepared.kind === "done") return prepared.outcome;
  return finishCall(deps, req.caller, prepared);
}

async function finishCall(
  deps: McpServiceDeps,
  caller: CallerContext,
  call: Extract<Prepared, { kind: "call" }>,
): Promise<ExecutionOutcome> {
  const started = Date.now();
  let result: ToolResult | null = null;
  let error: { code: string; message: string } | null = null;
  try {
    result = sanitiseResult(
      await callRemoteTool(call.endpoint, deps.fetch, call.upstreamName, call.args),
    );
  } catch (e) {
    const remote = toRemoteError(e);
    error = { code: remote.code, message: remote.message };
  }
  const durationMs = Date.now() - started;
  const status = error || result?.isError ? "failed" : "succeeded";
  if (!error && result?.isError)
    error = { code: "TOOL_ERROR", message: "The tool reported an error." };
  const stored = result ? boundJson(redactValue(result), RESULT_STORE_BYTES).value : null;

  await deps.db.asUser(caller, async (tx) => {
    await tx.query(
      `update public.mcp_executions set status = $2, result = $3, is_error = $4, error_code = $5,
         error_message = $6, finished_at = now(), duration_ms = $7 where id = $1`,
      [
        call.executionId,
        status,
        stored === null ? null : JSON.stringify(stored),
        status === "failed",
        error?.code ?? null,
        error?.message ?? null,
        durationMs,
      ],
    );
    if (call.approvalId) {
      await tx.query("update public.approval_requests set status = $2 where id = $1", [
        call.approvalId,
        status === "succeeded" ? "executed" : "failed",
      ]);
    }
  });
  return { status, executionId: call.executionId, result, error, durationMs };
}

/**
 * The execution an automation request key already produced, if any (D-057). Agent and workflow
 * runs look this up before calling a tool so a resumed or retried run never repeats a write.
 */
export interface PriorExecution {
  executionId: string;
  status: "denied" | "awaiting_approval" | "running" | "succeeded" | "failed" | "cancelled";
  result: ToolResult | null;
  errorMessage: string | null;
  decisionReason: string;
  approvalId: string | null;
  approvalStatus: string | null;
}

/**
 * The earlier agent or workflow execution for a request key (D-057). Matches the run's identity,
 * channel and tool as well as the key, so a row someone else recorded under a predictable key (for
 * example through the REST API) is never mistaken for the run's own call (D-070).
 */
export async function findExecutionByRequest(
  db: Queryable,
  organisationId: string,
  requestId: string,
  match: { requestedBy: string; toolId: string | null; channel: "ai" | "automation" },
): Promise<PriorExecution | null> {
  const found = await row<PriorExecution>(
    db,
    `select e.id as "executionId", e.status::text as status, e.result, e.error_message as "errorMessage",
       e.decision_reason as "decisionReason", a.id as "approvalId", a.status::text as "approvalStatus"
     from public.mcp_executions e left join public.approval_requests a on a.execution_id = e.id
     where e.organisation_id = $1 and e.request_id = $2 and e.requested_by = $3
       and e.channel = $5 and ($4::uuid is null or e.tool_id = $4)
     order by e.created_at desc limit 1`,
    [organisationId, requestId, match.requestedBy, match.toolId, match.channel],
  );
  return found ?? null;
}

// ───────────────────────────── Approvals ─────────────────────────────

interface ApprovalRow {
  id: string;
  organisationId: string;
  environmentId: string;
  toolId: string;
  executionId: string;
  requestedBy: string | null;
  clientRegistrationId: string | null;
  status: string;
  expired: boolean;
  arguments: Record<string, unknown>;
  argumentsHash: string;
  toolVersion: number;
  schemaHash: string;
  environmentKind: string;
  agentRunId: string | null;
  workflowRunId: string | null;
}

export type ApprovalDecision = { approve: true } | { approve: false; reason?: string };

export interface ApprovalResult {
  approvalId: string;
  status: "approved" | "rejected" | "expired" | "cancelled" | "executed" | "failed";
  reason?: string;
  execution?: ExecutionOutcome;
  /** The run waiting on this decision, to resume through the queue (D-054). */
  agentRunId?: string | null;
  workflowRunId?: string | null;
}

async function closeApproval(
  tx: Queryable,
  a: ApprovalRow,
  status: "rejected" | "expired" | "cancelled",
  code: string,
  message: string,
  rejectionReason: string | null = null,
) {
  await tx.query(
    "update public.approval_requests set status = $2, rejection_reason = $3 where id = $1",
    [a.id, status, rejectionReason],
  );
  await tx.query(
    `update public.mcp_executions set status = 'cancelled', error_code = $2, error_message = $3,
       finished_at = now() where id = $1`,
    [a.executionId, code, message],
  );
}

/**
 * Decides a pending approval. Only reachable through an authenticated human session (REST); MCP
 * tokens cannot call it, so an AI client can never approve its own request. On approval the
 * request is re-checked against the current tool version, the exact stored arguments, the
 * requester's current role and token, and the current policy — then consumed atomically.
 */
export async function decideApproval(
  deps: McpServiceDeps,
  caller: CallerContext,
  approvalId: string,
  decision: ApprovalDecision,
): Promise<ApprovalResult> {
  const step = await deps.db.asUser<
    | { kind: "final"; result: ApprovalResult }
    | (Extract<Prepared, { kind: "call" }> & {
        approvalId: string;
        agentRunId: string | null;
        workflowRunId: string | null;
      })
  >(caller, async (tx) => {
    const a = await row<ApprovalRow>(
      tx,
      `select a.id, a.organisation_id as "organisationId", a.environment_id as "environmentId",
         a.tool_id as "toolId", a.execution_id as "executionId", a.requested_by as "requestedBy",
         a.client_registration_id as "clientRegistrationId", a.status, a.expires_at <= now() as expired,
         a.arguments, a.arguments_hash as "argumentsHash", a.tool_version as "toolVersion",
         a.schema_hash as "schemaHash", e.kind as "environmentKind",
         a.agent_run_id as "agentRunId", a.workflow_run_id as "workflowRunId"
       from public.approval_requests a
       join public.project_environments e on e.id = a.environment_id
       where a.id = $1
       for update of a`,
      [approvalId],
    );
    if (!a) throw notFound("Approval request not found.");
    const role = await requireRole(tx, a.organisationId);
    // The rules below depend on the environment, so it must be the tool's own (S-2).
    const ctx = await loadToolContext(tx, { toolId: a.toolId });
    if (ctx.environmentId !== a.environmentId || ctx.organisationId !== a.organisationId) {
      throw new HttpError(409, "CONFLICT", "This request does not match its tool's environment.");
    }
    if (a.status !== "pending")
      throw new HttpError(409, "CONFLICT", "This request was already decided.");
    const allowed = canApprove({
      approverRole: role,
      approverId: caller.userId,
      requesterId: a.requestedBy ?? "",
      environmentKind: ctx.environmentKind,
      automated: a.agentRunId !== null || a.workflowRunId !== null,
    });
    if (!allowed.ok) throw forbidden(allowed.reason);

    const final = (status: ApprovalResult["status"], reason?: string) => ({
      kind: "final" as const,
      result: {
        approvalId: a.id,
        status,
        agentRunId: a.agentRunId,
        workflowRunId: a.workflowRunId,
        ...(reason ? { reason } : {}),
      },
    });
    if (a.expired) {
      await closeApproval(tx, a, "expired", "APPROVAL_EXPIRED", "The approval request expired.");
      return final("expired", "The approval request expired.");
    }
    if (!decision.approve) {
      const reason = decision.reason?.trim() || null;
      await closeApproval(
        tx,
        a,
        "rejected",
        "APPROVAL_REJECTED",
        "Rejected by an approver.",
        reason,
      );
      return final("rejected", reason ?? undefined);
    }

    // Recheck at execution time (blueprint §22, §45).
    const requester = a.requestedBy
      ? await row<{ role: OrgRole }>(
          tx,
          `select role from public.organisation_members
           where organisation_id = $1 and user_id = $2 and status = 'active'`,
          [a.organisationId, a.requestedBy],
        )
      : undefined;
    const tokenActive = a.clientRegistrationId
      ? (
          await row<{ ok: boolean }>(tx, "select private.registration_active($1) as ok", [
            a.clientRegistrationId,
          ])
        )?.ok === true
      : true;
    let stale: string | null = null;
    if (ctx.version !== a.toolVersion || ctx.schemaHash !== a.schemaHash) {
      stale = "The tool changed after this request was made.";
    } else if (argumentsHash(a.arguments) !== a.argumentsHash) {
      stale = "The stored arguments do not match their hash.";
    } else if (!requester) {
      stale = "The requester is no longer a member of the organisation.";
    } else if (!tokenActive) {
      stale = "The access token used for this request was revoked or expired.";
    } else {
      const recheck = policyFor(ctx, requester.role);
      if (recheck.outcome === "deny")
        stale = `Current policy blocks this action: ${recheck.reason}`;
    }
    if (stale) {
      await closeApproval(tx, a, "cancelled", "APPROVAL_STALE", stale);
      return final("cancelled", stale);
    }

    // Consume atomically: only one decision can move the request out of `pending`.
    const consumed = await rows(
      tx,
      "update public.approval_requests set status = 'approved' where id = $1 and status = 'pending' returning id",
      [a.id],
    );
    if (consumed.length === 0)
      throw new HttpError(409, "CONFLICT", "This request was already decided.");
    const endpoint = await resolveEndpoint(tx, deps.vault, {
      id: ctx.connectionId,
      url: ctx.url,
      authType: ctx.authType,
      timeoutMs: ctx.timeoutMs,
    });
    await tx.query(
      "update public.mcp_executions set status = 'running', started_at = now() where id = $1",
      [a.executionId],
    );
    return {
      kind: "call",
      executionId: a.executionId,
      endpoint,
      upstreamName: ctx.name,
      args: a.arguments,
      approvalId: a.id,
      agentRunId: a.agentRunId,
      workflowRunId: a.workflowRunId,
    };
  });
  if (step.kind === "final") return step.result;
  const execution = await finishCall(deps, caller, step);
  return {
    approvalId: step.approvalId,
    status: execution.status === "succeeded" ? "executed" : "failed",
    execution,
    agentRunId: step.agentRunId,
    workflowRunId: step.workflowRunId,
  };
}

// ───────────────────────────── Connection test and discovery ─────────────────────────────

interface ConnectionRow extends ConnectionRef {
  organisationId: string;
  projectId: string;
  environmentId: string;
  namespace: string;
  canConfigure: boolean;
}

async function loadConnectionForConfig(
  tx: Queryable,
  connectionId: string,
): Promise<ConnectionRow> {
  const c = await row<ConnectionRow>(
    tx,
    `select c.id, c.organisation_id as "organisationId", c.project_id as "projectId",
       c.environment_id as "environmentId", c.namespace, c.url, c.auth_type as "authType",
       c.timeout_ms as "timeoutMs", private.can_configure_mcp(c.organisation_id, c.project_id) as "canConfigure"
     from public.mcp_connections c where c.id = $1`,
    [connectionId],
  );
  if (!c) throw notFound("Connection not found.");
  await requireRole(tx, c.organisationId);
  if (!c.canConfigure) throw forbidden();
  return c;
}

export interface HealthResult {
  status: "healthy" | "degraded" | "down";
  latencyMs: number | null;
  protocolVersion: string | null;
  serverName: string | null;
  serverVersion: string | null;
  error: string | null;
}

export function healthFromProbe(
  probe: ServerProbe | null,
  error: unknown,
  timeoutMs: number,
): HealthResult {
  if (!probe) {
    return {
      status: "down",
      latencyMs: null,
      protocolVersion: null,
      serverName: null,
      serverVersion: null,
      error: toRemoteError(error).message,
    };
  }
  return {
    status: probe.latencyMs > timeoutMs / 2 ? "degraded" : "healthy",
    latencyMs: probe.latencyMs,
    protocolVersion: probe.protocolVersion,
    serverName: probe.serverName,
    serverVersion: probe.serverVersion,
    error: null,
  };
}

/** Records a health check and mirrors it onto the connection (shared with the worker monitor). */
export async function recordHealth(
  tx: Queryable,
  c: { id: string; organisationId: string; projectId: string; environmentId: string },
  health: HealthResult,
  probe: ServerProbe | null,
  source: "manual" | "monitor",
  checkedBy: string | null,
) {
  await tx.query(
    `insert into public.mcp_health_checks (organisation_id, project_id, environment_id, connection_id,
       status, latency_ms, protocol_version, error, source, checked_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      c.organisationId,
      c.projectId,
      c.environmentId,
      c.id,
      health.status,
      health.latencyMs,
      health.protocolVersion,
      health.error,
      source,
      checkedBy,
    ],
  );
  await tx.query(
    `update public.mcp_connections set health_status = $2, last_checked_at = now(),
       last_latency_ms = $3, last_error = $4,
       protocol_version = coalesce($5, protocol_version), server_name = coalesce($6, server_name),
       server_version = coalesce($7, server_version),
       capabilities = coalesce($8::jsonb, capabilities), instructions = coalesce($9, instructions)
     where id = $1`,
    [
      c.id,
      health.status,
      health.latencyMs,
      health.error,
      health.protocolVersion,
      health.serverName,
      health.serverVersion,
      probe ? JSON.stringify(probe.capabilities) : null,
      probe?.instructions ?? null,
    ],
  );
}

/** Connection test (ZION-029). */
export async function testConnection(
  deps: McpServiceDeps,
  caller: CallerContext,
  connectionId: string,
): Promise<HealthResult> {
  const { connection, endpoint } = await deps.db.asUser(caller, async (tx) => {
    const connection = await loadConnectionForConfig(tx, connectionId);
    return { connection, endpoint: await resolveEndpoint(tx, deps.vault, connection) };
  });
  let probe: ServerProbe | null = null;
  let failure: unknown = null;
  try {
    probe = await probeServer(endpoint, deps.fetch);
  } catch (error) {
    failure = error;
  }
  const health = healthFromProbe(probe, failure, connection.timeoutMs);
  await deps.db.asUser(caller, (tx) =>
    recordHealth(tx, connection, health, probe, "manual", caller.userId),
  );
  return health;
}

export interface DiscoverySummary {
  toolCount: number;
  added: number;
  changed: number;
  removed: number;
  unchanged: number;
  skipped: number;
  protocolVersion: string | null;
}

const higherRisk = (a: RiskLevel, b: RiskLevel) =>
  RISK_LEVELS.indexOf(a) >= RISK_LEVELS.indexOf(b) ? a : b;

/** Capability and tool discovery (ZION-030/031/032). New and changed tools wait for review. */
export async function discoverTools(
  deps: McpServiceDeps,
  caller: CallerContext,
  connectionId: string,
): Promise<DiscoverySummary> {
  const { connection, endpoint } = await deps.db.asUser(caller, async (tx) => {
    const connection = await loadConnectionForConfig(tx, connectionId);
    return { connection, endpoint: await resolveEndpoint(tx, deps.vault, connection) };
  });
  let discovered: Awaited<ReturnType<typeof discoverServer>>;
  try {
    discovered = await discoverServer(endpoint, deps.fetch);
  } catch (error) {
    throw remoteHttpError(error);
  }

  return deps.db.asUser(caller, async (tx) => {
    const c = connection;
    const summary: DiscoverySummary = {
      toolCount: 0,
      added: 0,
      changed: 0,
      removed: 0,
      unchanged: 0,
      skipped: 0,
      protocolVersion: discovered.protocolVersion,
    };
    const tools = discovered.tools.filter((tool) => {
      const fits = Buffer.byteLength(JSON.stringify(tool), "utf8") <= MAX_TOOL_DEFINITION_BYTES;
      if (!fits) summary.skipped += 1;
      return fits;
    });
    const existing = await rows<{
      id: string;
      name: string;
      schemaHash: string;
      riskLevel: RiskLevel;
      removedAt: string | null;
    }>(
      tx,
      `select id, name, schema_hash as "schemaHash", risk_level as "riskLevel", removed_at as "removedAt"
       from public.mcp_tools where connection_id = $1`,
      [c.id],
    );
    const byName = new Map(existing.map((t) => [t.name, t]));
    const used = new Set(
      (
        await rows<{ n: string }>(
          tx,
          "select namespaced_name as n from public.mcp_tools where environment_id = $1",
          [c.environmentId],
        )
      ).map((r) => r.n),
    );
    const proposed = namespaceTools(
      c.namespace,
      tools.map((t) => t.name),
    );
    const insertVersion = (
      toolId: string,
      version: number,
      hash: string,
      tool: (typeof tools)[number],
    ) =>
      tx.query(
        `insert into public.mcp_tool_versions (organisation_id, project_id, environment_id, tool_id,
           version, schema_hash, description, input_schema, output_schema, annotations)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          c.organisationId,
          c.projectId,
          c.environmentId,
          toolId,
          version,
          hash,
          tool.description ?? null,
          JSON.stringify(tool.inputSchema ?? { type: "object" }),
          tool.outputSchema ? JSON.stringify(tool.outputSchema) : null,
          tool.annotations ? JSON.stringify(tool.annotations) : null,
        ],
      );

    for (const tool of tools) {
      const hash = toolSchemaHash(tool);
      const prev = byName.get(tool.name);
      const definition = [
        tool.title ?? tool.annotations?.title ?? null,
        tool.description?.slice(0, 8000) ?? null,
        JSON.stringify(tool.inputSchema ?? { type: "object" }),
        tool.outputSchema ? JSON.stringify(tool.outputSchema) : null,
        tool.annotations ? JSON.stringify(tool.annotations) : null,
        hash,
      ];
      if (!prev) {
        let namespaced = proposed.get(tool.name)!;
        if (used.has(namespaced)) {
          namespaced = `${namespaced.slice(0, 57)}_${sha256Hex(`${c.id}:${tool.name}`).slice(0, 6)}`;
        }
        used.add(namespaced);
        const cls = classifyTool(tool);
        const inserted = await row<{ id: string }>(
          tx,
          `insert into public.mcp_tools (organisation_id, project_id, environment_id, connection_id,
             name, namespaced_name, title, description, input_schema, output_schema, annotations,
             schema_hash, risk_level, operation_type)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning id`,
          [
            c.organisationId,
            c.projectId,
            c.environmentId,
            c.id,
            tool.name,
            namespaced,
            ...definition,
            cls.riskLevel,
            cls.operationType,
          ],
        );
        await insertVersion(inserted!.id, 1, hash, tool);
        summary.added += 1;
      } else if (prev.schemaHash !== hash) {
        const risk = higherRisk(prev.riskLevel, classifyTool(tool).riskLevel);
        const updated = await row<{ version: number }>(
          tx,
          `update public.mcp_tools set title = $2, description = $3, input_schema = $4,
             output_schema = $5, annotations = $6, schema_hash = $7, version = version + 1,
             review_status = 'changed', enabled = false, risk_level = $8,
             last_discovered_at = now(), removed_at = null
           where id = $1 returning version`,
          [prev.id, ...definition, risk],
        );
        await insertVersion(prev.id, updated!.version, hash, tool);
        summary.changed += 1;
      } else {
        await tx.query(
          "update public.mcp_tools set last_discovered_at = now(), removed_at = null where id = $1",
          [prev.id],
        );
        summary.unchanged += 1;
      }
    }
    const offered = new Set(tools.map((t) => t.name));
    for (const prev of existing) {
      if (!offered.has(prev.name) && !prev.removedAt) {
        await tx.query(
          "update public.mcp_tools set removed_at = now(), enabled = false where id = $1",
          [prev.id],
        );
        summary.removed += 1;
      }
    }
    summary.toolCount = tools.length;
    const health = healthFromProbe(discovered, null, c.timeoutMs);
    await recordHealth(tx, c, health, discovered, "manual", caller.userId);
    await tx.query(
      "update public.mcp_connections set tool_count = $2, last_discovered_at = now() where id = $1",
      [c.id, tools.length],
    );
    return summary;
  });
}
