import {
  notify,
  projectApprovers,
  projectManagers,
  renderTemplate,
  startAgentRun,
  type AutomationDeps,
} from "@zion/agents";
import { resolveEmbedder } from "@zion/ai";
import { enterScope, type CallerContext, type Queryable } from "@zion/database";
import { HttpError } from "@zion/http";
import { searchKnowledge, selectSources, sourceLabel } from "@zion/knowledge";
import { executeTool, findExecutionByRequest, type ToolResult } from "@zion/mcp";
import { redactText, redactValue } from "@zion/security";
import type { SupportJob } from "@zion/support";

import {
  evaluateCondition,
  incoming,
  resolveOperand,
  RETRYABLE_TYPES,
  topoOrder,
  validateDefinition,
  type WorkflowNode,
} from "./definition";

/**
 * Workflow execution engine (ZION-095 … ZION-097, blueprint §43, D-055, D-057). One worker at a
 * time holds a short lease on a run and moves it forward:
 *
 *   for each node in topological order whose inputs are settled: skip it (no incoming edge taken),
 *   or execute it once (`unique (run_id, node_id)`). Nodes that wait — agents, investigations,
 *   approvals, timers, retry back-off — leave the run `waiting` / `awaiting_approval`; the child's
 *   completion or the 15-second tick resumes it.
 *
 * Every action runs as the run's identity (RLS). Record changes commit together with their step.
 */
export interface WorkflowDeps extends AutomationDeps {
  enqueueSupport(job: SupportJob): Promise<unknown>;
  /** A trigger whose run could not be started (logged by the worker; never thrown). */
  report?(problem: {
    triggerId: string;
    organisationId: string;
    kind: "schedule" | "event";
    retry: boolean;
    error: string;
  }): void;
}

const LEASE_SECONDS = 120;
const TERMINAL_STEP = new Set(["succeeded", "failed", "skipped", "cancelled"]);
const BACKOFF_SECONDS = 30;
/** Upper bound on how often one run is picked up (each wait or approval adds one). */
const MAX_ADVANCES = 200;

interface RunRow {
  id: string;
  organisationId: string;
  projectId: string;
  workflowId: string;
  workflowName: string;
  status: string;
  triggerKind: string;
  depth: number;
  runAs: string | null;
  requestedBy: string | null;
  input: Record<string, unknown>;
  definition: unknown;
  startedAt: string | null;
}

interface StepRow {
  id: string;
  nodeId: string;
  status: string;
  attempt: number;
  output: Record<string, unknown> | null;
  errorMessage: string | null;
  agentRunId: string | null;
  investigationId: string | null;
  approvalRequestId: string | null;
  workflowApprovalId: string | null;
  executionId: string | null;
  resumeAt: Date | null;
}

type Refs = Partial<
  Pick<
    StepRow,
    "agentRunId" | "investigationId" | "approvalRequestId" | "workflowApprovalId" | "executionId"
  >
>;

type Outcome =
  | { status: "succeeded"; output: Record<string, unknown>; committed?: boolean }
  | { status: "waiting"; resumeAt?: Date | null; refs?: Refs }
  | { status: "awaiting_approval"; refs?: Refs }
  | { status: "failed"; error: string; retryable: boolean }
  | { status: "cancel_run"; reason: string };

const RUN_SQL = `select r.id, r.organisation_id as "organisationId", r.project_id as "projectId",
  r.workflow_id as "workflowId", w.name as "workflowName", r.status::text as status,
  r.trigger_kind as "triggerKind", r.depth, r.run_as as "runAs", r.requested_by as "requestedBy", r.input,
  v.definition, r.started_at as "startedAt"
  from public.workflow_runs r
  join public.workflows w on w.id = r.workflow_id
  join public.workflow_versions v on v.id = r.workflow_version_id`;

const STEP_SQL = `select id, node_id as "nodeId", status::text as status, attempt, output,
  error_message as "errorMessage", agent_run_id as "agentRunId", investigation_id as "investigationId",
  approval_request_id as "approvalRequestId", workflow_approval_id as "workflowApprovalId",
  execution_id as "executionId", resume_at as "resumeAt"
  from public.workflow_run_steps where run_id = $1`;

async function loadSteps(db: Queryable, runId: string) {
  const { rows } = await db.query<StepRow>(STEP_SQL, [runId]);
  return new Map(
    rows.map((s) => [s.nodeId, { ...s, resumeAt: s.resumeAt ? new Date(s.resumeAt) : null }]),
  );
}

async function insertStep(
  db: Queryable,
  run: RunRow,
  node: WorkflowNode,
  status: string,
  output: Record<string, unknown> | null = null,
): Promise<StepRow | null> {
  const { rows } = await db.query<StepRow>(
    `insert into public.workflow_run_steps (organisation_id, run_id, node_id, node_type, status, output, finished_at)
     values ($1, $2, $3, $4, $5::text::public.workflow_step_status, $6,
       case when $5::text in ('succeeded', 'skipped') then now() end)
     on conflict (run_id, node_id) do nothing
     returning id, node_id as "nodeId", status::text as status, attempt, output, error_message as "errorMessage",
       agent_run_id as "agentRunId", investigation_id as "investigationId", approval_request_id as "approvalRequestId",
       workflow_approval_id as "workflowApprovalId", execution_id as "executionId", resume_at as "resumeAt"`,
    [
      run.organisationId,
      run.id,
      node.id,
      node.type,
      status,
      output ? JSON.stringify(output) : null,
    ],
  );
  return rows[0] ?? null;
}

async function updateStep(
  db: Queryable,
  step: StepRow,
  set: {
    status: string;
    output?: Record<string, unknown> | null;
    error?: string | null;
    resumeAt?: Date | null;
    attempt?: number;
    refs?: Refs;
    clearRefs?: boolean;
  },
) {
  const refs = set.clearRefs ? {} : { ...pickRefs(step), ...(set.refs ?? {}) };
  await db.query(
    `update public.workflow_run_steps set status = $2::text::public.workflow_step_status, output = $3,
       error_message = $4, resume_at = $5, attempt = $6, agent_run_id = $7, investigation_id = $8,
       approval_request_id = $9, workflow_approval_id = $10, execution_id = $11,
       finished_at = case when $2::text in ('succeeded', 'failed', 'skipped', 'cancelled') then now() end
     where id = $1`,
    [
      step.id,
      set.status,
      set.output === undefined
        ? step.output
          ? JSON.stringify(step.output)
          : null
        : set.output
          ? JSON.stringify(set.output)
          : null,
      set.error === undefined ? step.errorMessage : (set.error?.slice(0, 2000) ?? null),
      set.resumeAt ?? null,
      set.attempt ?? step.attempt,
      refs.agentRunId ?? null,
      refs.investigationId ?? null,
      refs.approvalRequestId ?? null,
      refs.workflowApprovalId ?? null,
      refs.executionId ?? null,
    ],
  );
}

const pickRefs = (s: StepRow): Refs => ({
  agentRunId: s.agentRunId,
  investigationId: s.investigationId,
  approvalRequestId: s.approvalRequestId,
  workflowApprovalId: s.workflowApprovalId,
  executionId: s.executionId,
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toolText(result: ToolResult | null): string {
  if (!result) return "";
  const pieces = result.content.map((b) =>
    b.type === "text" && typeof b.text === "string" ? b.text : JSON.stringify(b),
  );
  if (result.structuredContent !== undefined && pieces.length === 0) {
    pieces.push(JSON.stringify(result.structuredContent));
  }
  return pieces.join("\n");
}

/** Renders every string inside tool arguments; structure and non-string values stay as written. */
function renderArguments(value: unknown, context: unknown): unknown {
  if (typeof value === "string") {
    const single = /^\s*\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}\s*$/.exec(value);
    return single ? resolveOperand(value, context) : renderTemplate(value, context, 10_000);
  }
  if (Array.isArray(value)) return value.map((v) => renderArguments(v, context));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, renderArguments(v, context)]),
    );
  }
  return value;
}

/**
 * Runs `personFn` as the run's identity (RLS), then — in the same transaction — `privilegedFn`
 * with the worker's own role, so a record change and its step commit together (D-057).
 */
/** Tool output as stored with executions: secrets removed by key and by pattern (W-6). */
const redacted = (result: ToolResult | null | undefined) =>
  result ? (redactValue(result) as ToolResult) : null;

/** Tool and agent nodes must name records of the run's own project. */
async function foreignReferences(
  deps: WorkflowDeps,
  run: { projectId: string },
  def: { nodes: WorkflowNode[] },
): Promise<number> {
  const tools: string[] = [];
  const agents: string[] = [];
  for (const n of def.nodes) {
    if (n.type === "tool") tools.push(n.config.toolId);
    if (n.type === "agent") agents.push(n.config.agentId);
  }
  if (tools.length + agents.length === 0) return 0;
  const { rows } = await deps.privileged.query<{ known: number }>(
    `select (select count(*) from public.mcp_tools where id = any($2::uuid[]) and project_id = $1)
          + (select count(*) from public.agents where id = any($3::uuid[]) and project_id = $1) as known`,
    [run.projectId, [...new Set(tools)], [...new Set(agents)]],
  );
  return new Set(tools).size + new Set(agents).size - Number(rows[0]?.known ?? 0);
}

async function asPersonThen<T>(
  deps: WorkflowDeps,
  caller: CallerContext,
  personFn: (tx: Queryable) => Promise<T>,
  privilegedFn: (tx: Queryable, value: T) => Promise<void>,
): Promise<T> {
  return deps.privileged.transaction(async (tx) => {
    await enterScope(tx, caller);
    const value = await personFn(tx);
    await tx.query("reset role");
    await privilegedFn(tx, value);
    return value;
  });
}

class NodeFailure extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}

async function executeNode(
  deps: WorkflowDeps,
  run: RunRow,
  node: WorkflowNode,
  step: StepRow,
  context: Record<string, unknown>,
): Promise<Outcome> {
  const runAs = run.runAs!;
  const key = `wf:${run.id}:${node.id}:${step.attempt}`;
  const caller: CallerContext = { userId: runAs, requestId: key };
  const render = (template: string, max?: number) => renderTemplate(template, context, max);
  const doneStep = (output: Record<string, unknown>) => async (tx: Queryable) =>
    updateStep(tx, step, { status: "succeeded", output, error: null });

  switch (node.type) {
    case "trigger":
      return { status: "succeeded", output: run.input };

    case "transform":
      return {
        status: "succeeded",
        output: Object.fromEntries(
          Object.entries(node.config.values).map(([k, v]) => [k, render(v, 4000)]),
        ),
      };

    case "condition": {
      const left = resolveOperand(node.config.left, context);
      const right = render(node.config.right, 500);
      const result = evaluateCondition(left, node.config.operator, right);
      return {
        status: "succeeded",
        output: {
          branch: result ? "true" : "false",
          value: typeof left === "string" ? left.slice(0, 500) : (left ?? null),
        },
      };
    }

    case "wait": {
      if (step.resumeAt && step.resumeAt.getTime() <= Date.now()) {
        return { status: "succeeded", output: { waitedMinutes: node.config.minutes } };
      }
      return {
        status: "waiting",
        resumeAt: step.resumeAt ?? new Date(Date.now() + node.config.minutes * 60_000),
      };
    }

    case "knowledge": {
      const query = render(node.config.query, 500).trim();
      if (query.length < 2) throw new NodeFailure("The knowledge query is empty.");
      const chunks = await deps.db.asUser(caller, async (tx) => {
        const embedder = await resolveEmbedder(tx, run.organisationId, deps, "user");
        let embedding = null;
        if (embedder) {
          try {
            const r = await embedder.embed([query], AbortSignal.timeout(15_000));
            embedding = {
              model: embedder.model,
              vector: r.vectors[0]!,
              minSimilarity: embedder.minSimilarity,
            };
          } catch {
            embedding = null;
          }
        }
        return selectSources(
          await searchKnowledge(tx, { projectId: run.projectId, query, embedding, limit: 10 }),
          node.config.limit,
          8_000,
        );
      });
      return {
        status: "succeeded",
        output: {
          count: chunks.length,
          results: chunks.map((c) => ({
            source: sourceLabel(c),
            excerpt: c.content.slice(0, 600),
          })),
          text: chunks
            .map((c, i) => `[${i + 1}] ${sourceLabel(c)}\n${c.content}`)
            .join("\n\n")
            .slice(0, 8000),
        },
      };
    }

    case "agent": {
      if (step.agentRunId) {
        const child = (
          await deps.privileged.query<{
            status: string;
            output: Record<string, unknown> | null;
            errorMessage: string | null;
          }>(
            `select status::text as status, output, error_message as "errorMessage" from public.agent_runs where id = $1`,
            [step.agentRunId],
          )
        ).rows[0];
        if (!child) throw new NodeFailure("The agent run disappeared.");
        if (child.status === "completed") {
          return {
            status: "succeeded",
            output: { runId: step.agentRunId, ...(child.output ?? {}) },
          };
        }
        if (child.status === "failed" || child.status === "timed_out") {
          throw new NodeFailure(
            `The agent run ${child.status === "timed_out" ? "timed out" : "failed"}: ${child.errorMessage ?? ""}`,
            true,
          );
        }
        if (child.status === "cancelled")
          throw new NodeFailure(`The agent run was cancelled: ${child.errorMessage ?? ""}`);
        return { status: "waiting" };
      }
      const started = await startAgentRun(deps.privileged, {
        agentId: node.config.agentId,
        triggerKind: "workflow",
        workflowRunId: run.id,
        workflowNode: node.id,
        depth: run.depth,
        runAs,
        input: render(node.config.input || "{{trigger}}", 20_000),
        dedupKey: key,
      });
      if ("error" in started) throw new NodeFailure(started.error);
      await deps.enqueue({ name: "agent.run", id: started.id });
      return { status: "waiting", refs: { agentRunId: started.id } };
    }

    case "investigate": {
      if (step.investigationId) {
        const inv = (
          await deps.privileged.query<{
            status: string;
            summary: string | null;
            errorMessage: string | null;
            confirmed: number;
            findings: number;
          }>(
            `select i.status::text as status, i.summary, i.error_message as "errorMessage",
               (select count(*)::int from public.investigation_findings f where f.investigation_id = i.id and f.status = 'confirmed') as confirmed,
               (select count(*)::int from public.investigation_findings f where f.investigation_id = i.id) as findings
             from public.investigations i where i.id = $1`,
            [step.investigationId],
          )
        ).rows[0];
        if (!inv) throw new NodeFailure("The investigation disappeared.");
        if (inv.status === "completed") {
          return {
            status: "succeeded",
            output: {
              investigationId: step.investigationId,
              summary: inv.summary ?? "",
              confirmedFindings: inv.confirmed,
              findings: inv.findings,
            },
          };
        }
        if (inv.status === "failed")
          throw new NodeFailure(`The investigation failed: ${inv.errorMessage ?? ""}`, true);
        if (inv.status === "cancelled") throw new NodeFailure("The investigation was cancelled.");
        return { status: "waiting" };
      }
      const ticketId = render(node.config.ticket, 200).trim();
      if (!UUID.test(ticketId))
        throw new NodeFailure("No ticket to investigate (the trigger has no ticket id).");
      let investigationId = "";
      await asPersonThen(
        deps,
        caller,
        async (tx) => {
          const t = (
            await tx.query<{ ok: boolean; subject: string | null; environmentId: string | null }>(
              `select private.can_investigate($1) and private.ticket_workable($2) as ok,
                 (select subject from public.support_tickets where id = $2 and project_id = $1) as subject,
                 (select environment_id from public.support_tickets where id = $2) as "environmentId"`,
              [run.projectId, ticketId],
            )
          ).rows[0];
          if (!t?.ok || !t.subject)
            throw new NodeFailure("The workflow's identity cannot investigate this ticket.");
          return t;
        },
        async (tx, t) => {
          const { rows } = await tx.query<{ id: string }>(
            `insert into public.investigations (organisation_id, project_id, environment_id, ticket_id, kind, title,
               inputs, trigger_type, requested_by)
             values ($1, $2, $3, $4, 'ticket', $5, '{}', 'automatic', $6) returning id`,
            [
              run.organisationId,
              run.projectId,
              t.environmentId,
              ticketId,
              t.subject!.slice(0, 300),
              runAs,
            ],
          );
          investigationId = rows[0]!.id;
          await updateStep(tx, step, { status: "waiting", refs: { investigationId } });
        },
      );
      await deps.enqueueSupport({ name: "investigation.run", id: investigationId });
      return { status: "waiting", refs: { investigationId } };
    }

    case "tool": {
      const prior = await findExecutionByRequest(deps.privileged, run.organisationId, key, {
        requestedBy: caller.userId,
        toolId: node.config.toolId,
        channel: "automation",
      });
      if (prior) {
        const refs = { executionId: prior.executionId, approvalRequestId: prior.approvalId };
        switch (prior.status) {
          case "succeeded":
            return {
              status: "succeeded",
              output: {
                executionId: prior.executionId,
                text: redactText(toolText(redacted(prior.result))).slice(0, 8000),
                structured: (redacted(prior.result)?.structuredContent ?? null) as never,
              },
            };
          case "failed":
            throw new NodeFailure(`The tool failed: ${prior.errorMessage ?? "error"}`, true);
          case "denied":
            throw new NodeFailure(`Denied by policy: ${prior.decisionReason}`);
          case "awaiting_approval":
            return { status: "awaiting_approval", refs };
          case "cancelled":
            return {
              status: "cancel_run",
              reason:
                prior.approvalStatus === "rejected"
                  ? "A person rejected the tool call."
                  : prior.approvalStatus === "expired"
                    ? "The tool approval expired."
                    : "The tool call was cancelled.",
            };
          default:
            throw new NodeFailure(
              "The earlier attempt did not report back; its outcome is unknown and it was not repeated.",
            );
        }
      }
      let outcome;
      try {
        outcome = await executeTool(deps.mcp, {
          caller,
          tool: { toolId: node.config.toolId },
          arguments: renderArguments(node.config.arguments, context),
          channel: "automation",
          origin: { workflowRunId: run.id },
        });
      } catch (error) {
        if (error instanceof HttpError) throw new NodeFailure(`Not run: ${error.message}`);
        throw error;
      }
      if (outcome.status === "denied")
        throw new NodeFailure(`Denied by policy (${outcome.code}): ${outcome.reason}`);
      if (outcome.status === "awaiting_approval") {
        await notifyApprovers(
          deps,
          run,
          `Workflow "${run.workflowName}" needs approval for a tool call`,
          outcome.reason,
          `approval:${outcome.approvalId}`,
        );
        return {
          status: "awaiting_approval",
          refs: { executionId: outcome.executionId, approvalRequestId: outcome.approvalId },
        };
      }
      if (outcome.status === "failed")
        throw new NodeFailure(`The tool failed: ${outcome.error?.message ?? "error"}`, true);
      return {
        status: "succeeded",
        output: {
          executionId: outcome.executionId,
          text: redactText(toolText(redacted(outcome.result))).slice(0, 8000),
          structured: (redacted(outcome.result)?.structuredContent ?? null) as never,
        },
      };
    }

    case "approval": {
      if (step.workflowApprovalId) {
        const a = (
          await deps.privileged.query<{
            status: string;
            decidedBy: string | null;
            note: string | null;
          }>(
            `select status, decided_by as "decidedBy", decision_note as note from public.workflow_approvals where id = $1`,
            [step.workflowApprovalId],
          )
        ).rows[0];
        if (a?.status === "approved") {
          return {
            status: "succeeded",
            output: {
              approvalId: step.workflowApprovalId,
              decidedBy: a.decidedBy,
              note: a.note ?? "",
            },
          };
        }
        if (a?.status === "pending") return { status: "awaiting_approval" };
        return {
          status: "cancel_run",
          reason:
            a?.status === "rejected"
              ? `Rejected at "${node.label ?? node.id}".`
              : `The approval "${node.label ?? node.id}" ${a?.status ?? "disappeared"}.`,
        };
      }
      let approvalId = "";
      await deps.privileged.transaction(async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          `insert into public.workflow_approvals (organisation_id, project_id, run_id, node_id, summary, details, requested_for, expires_at)
           values ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(hours => $8))
           on conflict (run_id, node_id) do update set updated_at = now() returning id`,
          [
            run.organisationId,
            run.projectId,
            run.id,
            node.id,
            render(node.config.summary, 500) || "Approve this step?",
            render(node.config.details, 4000),
            runAs,
            node.config.expiresHours,
          ],
        );
        approvalId = rows[0]!.id;
        await updateStep(tx, step, {
          status: "awaiting_approval",
          refs: { workflowApprovalId: approvalId },
        });
      });
      await notifyApprovers(
        deps,
        run,
        `Workflow "${run.workflowName}" is waiting for approval`,
        render(node.config.summary, 500),
        `workflow-approval:${approvalId}`,
      );
      return { status: "awaiting_approval", refs: { workflowApprovalId: approvalId } };
    }

    case "update_ticket": {
      const ticketId = render(node.config.ticket, 200).trim();
      if (!UUID.test(ticketId))
        throw new NodeFailure("No ticket to update (the trigger has no ticket id).");
      const output = {
        ticketId,
        status: node.config.status ?? null,
        priority: node.config.priority ?? null,
      };
      await asPersonThen(
        deps,
        caller,
        async (tx) => {
          const { rows } = await tx.query<{ id: string }>(
            `update public.support_tickets set status = coalesce($3::text::public.ticket_status, status),
               priority = coalesce($4::text::public.ticket_priority, priority)
             where id = $1 and project_id = $2 returning id`,
            [ticketId, run.projectId, node.config.status ?? null, node.config.priority ?? null],
          );
          if (rows.length === 0)
            throw new NodeFailure(
              "The ticket is not in this project, or the workflow's identity cannot change it.",
            );
          const comment = render(node.config.comment, 4000).trim();
          if (comment) {
            await tx.query(
              `insert into public.ticket_comments (organisation_id, ticket_id, author_id, kind, body)
               values ($1, $2, $3, 'internal', $4)`,
              [run.organisationId, ticketId, runAs, comment],
            );
          }
        },
        doneStep(output),
      );
      return { status: "succeeded", output, committed: true };
    }

    case "create_task": {
      let output: Record<string, unknown> = {};
      await asPersonThen(
        deps,
        caller,
        async (tx) => {
          const { rows } = await tx.query<{ id: string; number: number }>(
            `insert into public.support_tickets (organisation_id, project_id, subject, description, priority, created_by)
             values ($1, $2, $3, $4, $5::text::public.ticket_priority, $6) returning id, number`,
            [
              run.organisationId,
              run.projectId,
              render(node.config.title, 300) || "Workflow task",
              render(node.config.description, 8000),
              node.config.priority,
              runAs,
            ],
          );
          output = { ticketId: rows[0]!.id, number: rows[0]!.number };
        },
        async (tx) => doneStep(output)(tx),
      );
      return { status: "succeeded", output, committed: true };
    }

    case "notify": {
      const recipients =
        node.config.recipients === "run_as"
          ? [runAs]
          : node.config.recipients === "approvers"
            ? await projectApprovers(deps.privileged, run.projectId)
            : await projectManagers(deps.privileged, run.projectId);
      const sent = await notify(deps.privileged, {
        organisationId: run.organisationId,
        projectId: run.projectId,
        userIds: recipients,
        kind: "workflow.message",
        title: render(node.config.title, 200) || run.workflowName,
        body: render(node.config.message, 2000),
        link: `workflow-runs/${run.id}`,
        dedupKey: key,
      });
      return { status: "succeeded", output: { recipients: sent } };
    }
  }
}

async function notifyApprovers(
  deps: WorkflowDeps,
  run: RunRow,
  title: string,
  body: string,
  dedupKey: string,
) {
  const approvers = (await projectApprovers(deps.privileged, run.projectId)).filter(
    (u) => u !== run.runAs && u !== run.requestedBy,
  );
  await notify(deps.privileged, {
    organisationId: run.organisationId,
    projectId: run.projectId,
    userIds: approvers,
    kind: "approval.requested",
    title,
    body,
    link: "approvals",
    dedupKey,
  });
}

/** Cancels what a finished run left open: approvals and child agent runs. */
async function closeChildren(deps: WorkflowDeps, runId: string) {
  await deps.privileged.query(
    `update public.workflow_approvals set status = 'cancelled' where run_id = $1 and status = 'pending'`,
    [runId],
  );
  await deps.privileged.transaction(async (tx) => {
    const { rows } = await tx.query<{ executionId: string }>(
      `update public.approval_requests set status = 'cancelled' where workflow_run_id = $1 and status = 'pending'
       returning execution_id as "executionId"`,
      [runId],
    );
    for (const r of rows) {
      await tx.query(
        `update public.mcp_executions set status = 'cancelled', error_code = 'RUN_CANCELLED',
           error_message = 'The workflow run ended.', finished_at = now() where id = $1 and status = 'awaiting_approval'`,
        [r.executionId],
      );
    }
  });
  const children = await deps.privileged.query<{ id: string }>(
    `update public.agent_runs set status = 'cancelled', error_code = 'PARENT_ENDED',
       error_message = 'The workflow run ended.', finished_at = now()
     where workflow_run_id = $1 and status in ('queued', 'running', 'awaiting_approval') returning id`,
    [runId],
  );
  for (const c of children.rows) await deps.enqueue({ name: "agent.run", id: c.id });
  await deps.privileged.query(
    `update public.workflow_run_steps set status = 'cancelled', finished_at = now()
     where run_id = $1 and status in ('running', 'waiting', 'awaiting_approval')`,
    [runId],
  );
}

function context(run: RunRow, steps: Map<string, StepRow>) {
  const outputs: Record<string, unknown> = {};
  for (const [id, s] of steps) if (s.status === "succeeded") outputs[id] = s.output ?? {};
  return { trigger: run.input, steps: outputs, run: { id: run.id, startedAt: run.startedAt } };
}

export async function advanceWorkflowRun(
  deps: WorkflowDeps,
  runId: string,
): Promise<{ status: string; reason?: string }> {
  const load = async () =>
    (await deps.privileged.query<RunRow>(`${RUN_SQL} where r.id = $1`, [runId])).rows[0];
  const run = await load();
  if (!run) return { status: "skipped", reason: "not found" };
  if (run.status === "cancelled") {
    await closeChildren(deps, run.id);
    return { status: "cancelled" };
  }
  if (["completed", "failed"].includes(run.status))
    return { status: "skipped", reason: run.status };
  const claimed = await deps.privileged.query(
    `update public.workflow_runs set status = 'running', lease_until = now() + make_interval(secs => $2),
       started_at = coalesce(started_at, now()), attempts = attempts + 1
     where id = $1 and status in ('queued', 'running', 'waiting', 'awaiting_approval')
       and (lease_until is null or lease_until < now()) returning attempts`,
    [run.id, LEASE_SECONDS],
  );
  if (claimed.rows.length === 0) return { status: "busy" };
  const attempt = Number((claimed.rows[0] as { attempts: number }).attempts);
  // Keeps the lease while work continues (W-7). The attempt number fences it: once the lease has
  // lapsed and another worker has claimed the run, this worker's renewal matches nothing and it stops.
  const renew = async () =>
    (
      await deps.privileged.query<{ status: string }>(
        `update public.workflow_runs set lease_until = now() + make_interval(secs => $2)
         where id = $1 and attempts = $3 and status = 'running' returning status::text as status`,
        [run.id, LEASE_SECONDS, attempt],
      )
    ).rows.length > 0;

  let end: { status: "completed" | "failed" | "cancelled"; message?: string } | null = null;
  if (attempt > MAX_ADVANCES) {
    end = { status: "failed", message: "The run stopped making progress and was ended." };
  }
  let parked: "waiting" | "awaiting_approval" = "waiting";
  try {
    // The publishing rules are applied again here: the stored definition is not trusted (W-5).
    const parsed = validateDefinition(run.definition);
    const order =
      parsed.definition && parsed.problems.length === 0 ? topoOrder(parsed.definition) : null;
    const foreign = parsed.definition ? await foreignReferences(deps, run, parsed.definition) : 0;
    if (end) {
      // already decided
    } else if (!parsed.definition || !order) {
      end = { status: "failed", message: "The published definition is invalid." };
    } else if (foreign > 0) {
      end = {
        status: "failed",
        message:
          "The definition uses a tool or agent that is not in this project (it may have been deleted).",
      };
    } else if (!run.runAs) {
      end = { status: "failed", message: "The person this workflow runs as no longer exists." };
    } else {
      const def = parsed.definition;
      const allowed = await deps.db.asUser(
        { userId: run.runAs, requestId: `wf:${run.id}` },
        async (tx) =>
          (
            await tx.query<{ ok: boolean }>("select private.can_run_automation($1) as ok", [
              run.projectId,
            ])
          ).rows[0]?.ok,
      );
      if (!allowed)
        end = {
          status: "failed",
          message: "The person this workflow runs as can no longer run it in this project.",
        };

      for (let pass = 0; !end && pass < def.nodes.length * 3 + 5; pass++) {
        if (!(await renew())) {
          const current = (
            await deps.privileged.query<{ status: string; attempts: number }>(
              "select status::text as status, attempts from public.workflow_runs where id = $1",
              [run.id],
            )
          ).rows[0];
          // Ended while this worker held it (cancelled by a person): close what is still open.
          // In every other state another worker has claimed or parked the run since this lease
          // lapsed; its approvals and child runs are theirs, so leave them alone.
          if (current?.status === "cancelled" || current?.status === "failed")
            await closeChildren(deps, run.id);
          else if (current && current.status !== "completed") return { status: "busy" };
          return { status: current?.status ?? "missing" };
        }
        const steps = await loadSteps(deps.privileged, run.id);
        const ctx = context(run, steps);
        let progressed = false;
        for (const node of order) {
          let step = steps.get(node.id);
          if (step && TERMINAL_STEP.has(step.status)) continue;
          if (!step) {
            if (node.type !== "trigger") {
              const edges = incoming(def, node.id);
              const sources = edges.map((e) => steps.get(e.from));
              if (sources.some((s) => !s || !TERMINAL_STEP.has(s.status))) continue;
              const taken = edges.some((e, i) => {
                const s = sources[i]!;
                return (
                  s.status === "succeeded" &&
                  (!e.branch || String((s.output ?? {}).branch) === e.branch)
                );
              });
              if (!taken) {
                await insertStep(deps.privileged, run, node, "skipped");
                progressed = true;
                continue;
              }
            }
            step = (await insertStep(deps.privileged, run, node, "running")) ?? undefined;
            if (!step) {
              progressed = true;
              break;
            }
          } else if (
            step.status === "waiting" &&
            step.resumeAt &&
            step.resumeAt.getTime() > Date.now()
          ) {
            continue;
          }

          if (!(await renew())) {
            // Go round again: the check at the top of the pass decides what the lost lease means.
            progressed = true;
            break;
          }
          let outcome: Outcome;
          try {
            outcome = await executeNode(deps, run, node, step, ctx);
          } catch (error) {
            if (error instanceof NodeFailure)
              outcome = { status: "failed", error: error.message, retryable: error.retryable };
            else throw error;
          }
          if (outcome.status === "succeeded") {
            if (!outcome.committed)
              await updateStep(deps.privileged, step, {
                status: "succeeded",
                output: outcome.output,
                error: null,
              });
            ctx.steps[node.id] = outcome.output;
            progressed = true;
          } else if (outcome.status === "waiting" || outcome.status === "awaiting_approval") {
            const refs = outcome.refs ?? {};
            const changed =
              step.status !== outcome.status ||
              Object.entries(refs).some(
                ([k, v]) => (step as never as Record<string, unknown>)[k] !== v,
              ) ||
              (outcome.status === "waiting" &&
                (outcome.resumeAt?.getTime() ?? null) !== (step.resumeAt?.getTime() ?? null));
            if (changed) {
              await updateStep(deps.privileged, step, {
                status: outcome.status,
                refs,
                resumeAt: outcome.status === "waiting" ? (outcome.resumeAt ?? null) : null,
              });
              progressed = true;
            }
          } else if (outcome.status === "failed") {
            const retries = RETRYABLE_TYPES.includes(node.type) ? node.retries : 0;
            if (outcome.retryable && step.attempt <= retries) {
              await updateStep(deps.privileged, step, {
                status: "waiting",
                error: outcome.error,
                attempt: step.attempt + 1,
                resumeAt: new Date(Date.now() + BACKOFF_SECONDS * 1000 * 2 ** (step.attempt - 1)),
                clearRefs: true,
              });
              progressed = true;
            } else {
              await updateStep(deps.privileged, step, { status: "failed", error: outcome.error });
              end = { status: "failed", message: `${node.label ?? node.id}: ${outcome.error}` };
              break;
            }
          } else {
            await updateStep(deps.privileged, step, { status: "cancelled", error: outcome.reason });
            end = { status: "cancelled", message: outcome.reason };
            break;
          }
        }
        if (!progressed) break;
      }
      if (!end) {
        const steps = await loadSteps(deps.privileged, run.id);
        if (def.nodes.every((n) => TERMINAL_STEP.has(steps.get(n.id)?.status ?? "")))
          end = { status: "completed" };
        else if ([...steps.values()].some((s) => s.status === "awaiting_approval"))
          parked = "awaiting_approval";
      }
    }
  } catch (error) {
    // Released as queued: the tick picks it up again, at most MAX_ADVANCES times in all.
    await deps.privileged.query(
      "update public.workflow_runs set lease_until = null, status = 'queued' where id = $1 and status = 'running' and attempts = $2",
      [run.id, attempt],
    );
    throw error;
  }

  if (end) {
    const { rows } = await deps.privileged.query(
      `update public.workflow_runs set status = $2::text::public.workflow_run_status, error_message = $3,
         finished_at = now(), lease_until = null where id = $1 and status = 'running' and attempts = $4 returning id`,
      [run.id, end.status, end.message?.slice(0, 2000) ?? null, attempt],
    );
    if (rows.length > 0 && end.status !== "completed") await closeChildren(deps, run.id);
    if (rows.length > 0 && end.status === "failed") {
      await notify(deps.privileged, {
        organisationId: run.organisationId,
        projectId: run.projectId,
        userIds: [run.runAs, run.requestedBy],
        kind: "run.failed",
        title: `Workflow "${run.workflowName}" failed`,
        body: end.message ?? "",
        link: `workflow-runs/${run.id}`,
        dedupKey: `workflow-run:${run.id}:failed:${Date.now()}`,
      });
    }
    if (rows.length > 0 && end.status === "completed" && run.triggerKind === "manual") {
      await notify(deps.privileged, {
        organisationId: run.organisationId,
        projectId: run.projectId,
        userIds: [run.requestedBy],
        kind: "run.completed",
        title: `Workflow "${run.workflowName}" finished`,
        link: `workflow-runs/${run.id}`,
        dedupKey: `workflow-run:${run.id}:completed`,
      });
    }
    return { status: end.status, reason: end.message };
  }
  await deps.privileged.query(
    `update public.workflow_runs set status = $2::text::public.workflow_run_status, lease_until = null
     where id = $1 and status = 'running' and attempts = $3`,
    [run.id, parked, attempt],
  );
  return { status: parked };
}

// ───────────────────────────── Starting runs ─────────────────────────────

/** Creates a run of a workflow's current version for the worker (schedules, events). Idempotent. */
export async function startWorkflowRun(
  db: Queryable,
  input: {
    workflowId: string;
    triggerKind: "schedule" | "event";
    triggerId: string | null;
    eventId?: string | null;
    depth: number;
    runAs: string | null;
    input: Record<string, unknown>;
    dedupKey: string;
  },
): Promise<{ id: string; created: boolean } | { error: string }> {
  const w = (
    await db.query<{
      organisationId: string;
      projectId: string;
      status: string;
      versionId: string | null;
      version: number;
    }>(
      `select w.organisation_id as "organisationId", w.project_id as "projectId", w.status::text as status,
         v.id as "versionId", w.current_version as version
       from public.workflows w left join public.workflow_versions v on v.workflow_id = w.id and v.version = w.current_version
       where w.id = $1`,
      [input.workflowId],
    )
  ).rows[0];
  if (!w) return { error: "The workflow no longer exists." };
  if (w.status !== "active" || !w.versionId) return { error: "The workflow is not active." };
  const inserted = await db.query<{ id: string }>(
    `insert into public.workflow_runs (organisation_id, project_id, workflow_id, workflow_version_id, version,
       trigger_kind, trigger_id, event_id, dedup_key, depth, run_as, input)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     on conflict (dedup_key) do nothing returning id`,
    [
      w.organisationId,
      w.projectId,
      input.workflowId,
      w.versionId,
      w.version,
      input.triggerKind,
      input.triggerId,
      input.eventId ?? null,
      input.dedupKey.slice(0, 300),
      Math.min(Math.max(input.depth, 0), 5),
      input.runAs,
      JSON.stringify(input.input),
    ],
  );
  if (inserted.rows[0]) return { id: inserted.rows[0].id, created: true };
  const existing = await db.query<{ id: string }>(
    "select id from public.workflow_runs where dedup_key = $1",
    [input.dedupKey.slice(0, 300)],
  );
  return existing.rows[0] ? { id: existing.rows[0].id, created: false } : { error: "Not created." };
}
