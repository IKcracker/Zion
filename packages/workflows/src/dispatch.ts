import {
  eventMatches,
  nextRunAt,
  renderTemplate,
  scheduleSchema,
  startAgentRun,
  type EventType,
} from "@zion/agents";
import { startWorkflowRun, type WorkflowDeps } from "./engine";

/**
 * The automation tick (every 15 seconds, D-056, D-057): expire automation approvals, fire due
 * schedules, dispatch outbox events to matching triggers, and resume or recover runs whose jobs
 * were lost. Every step is idempotent: claims compare-and-set, runs carry unique dedup keys.
 */
export const MAX_EVENT_DEPTH = 3;

interface TriggerRow {
  id: string;
  organisationId: string;
  projectId: string;
  workflowId: string | null;
  agentId: string | null;
  schedule: unknown;
  eventType: string | null;
  filters: Record<string, string>;
  inputTemplate: string;
  nextRunAt: string | null;
  ownerStatus: string;
  runAs: string | null;
  /** Paid, trialing or in grace (D-061); automations of lapsed organisations are skipped. */
  billingActive: boolean;
}

const TRIGGER_SQL = `select t.id, t.organisation_id as "organisationId", t.project_id as "projectId",
  t.workflow_id as "workflowId", t.agent_id as "agentId", t.schedule, t.event_type as "eventType", t.filters,
  t.input_template as "inputTemplate", t.next_run_at as "nextRunAt",
  coalesce(w.status::text, a.status::text) as "ownerStatus", coalesce(w.run_as, a.run_as) as "runAs",
  private.subscription_active(t.organisation_id) as "billingActive"
  from public.automation_triggers t
  left join public.workflows w on w.id = t.workflow_id
  left join public.agents a on a.id = t.agent_id`;

/** A firing is retried for this long after a passing failure, then given up (and reported). */
export const RETRY_WINDOW_MS = 10 * 60_000;

/**
 * Failures that pass by themselves: lost connections, serialisation failures and deadlocks, a
 * database short of resources or shutting down, lock timeouts, and errors that never reached
 * Postgres (no SQLSTATE: the queue or the network). Anything else is a decision (a plan that no
 * longer includes workflows, ZB402; a refused write) and will not change on a second try.
 */
export function isTransient(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code !== "string" || !/^[0-9A-Z]{5}$/.test(code)) return true;
  return /^(08|40|53|57)/.test(code) || code === "55P03";
}

type Started = "started" | "skipped" | "retry";

/**
 * Starts one trigger's run. A failure belongs to that trigger alone: other triggers and tenants
 * still run (W-2). It is reported, and a passing failure asks the caller to fire again on a later
 * tick; the run's dedup key makes that safe.
 */
async function start(
  deps: WorkflowDeps,
  trigger: TriggerRow,
  input: Parameters<typeof startUnsafe>[2],
): Promise<Started> {
  try {
    return (await startUnsafe(deps, trigger, input)) ? "started" : "skipped";
  } catch (error) {
    const retry = isTransient(error);
    deps.report?.({
      triggerId: trigger.id,
      organisationId: trigger.organisationId,
      kind: input.kind,
      retry,
      error: error instanceof Error ? error.message.slice(0, 300) : "unknown error",
    });
    return retry ? "retry" : "skipped";
  }
}

async function startUnsafe(
  deps: WorkflowDeps,
  trigger: TriggerRow,
  input: {
    kind: "schedule" | "event";
    dedupKey: string;
    eventId?: string;
    depth: number;
    payload: Record<string, unknown>;
  },
) {
  if (trigger.ownerStatus !== "active" || !trigger.runAs || !trigger.billingActive) return false;
  if (trigger.workflowId) {
    const run = await startWorkflowRun(deps.privileged, {
      workflowId: trigger.workflowId,
      triggerKind: input.kind,
      triggerId: trigger.id,
      eventId: input.eventId ?? null,
      depth: input.depth,
      runAs: trigger.runAs,
      input: input.payload,
      dedupKey: input.dedupKey,
    });
    if ("id" in run && run.created) await deps.enqueue({ name: "workflow.advance", id: run.id });
    return "id" in run && run.created;
  }
  const text = trigger.inputTemplate
    ? renderTemplate(trigger.inputTemplate, { event: input.payload, trigger: input.payload })
    : JSON.stringify(input.payload);
  const run = await startAgentRun(deps.privileged, {
    agentId: trigger.agentId!,
    triggerKind: input.kind,
    triggerId: trigger.id,
    eventId: input.eventId ?? null,
    depth: input.depth,
    runAs: trigger.runAs,
    input: text,
    dedupKey: input.dedupKey,
  });
  if ("id" in run && run.created) await deps.enqueue({ name: "agent.run", id: run.id });
  return "id" in run && run.created;
}

export async function fireSchedules(deps: WorkflowDeps, now = new Date()) {
  const { rows } = await deps.privileged.query<TriggerRow>(
    `${TRIGGER_SQL} where t.kind = 'schedule' and t.next_run_at <= $1 order by t.next_run_at limit 50`,
    [now.toISOString()],
  );
  let fired = 0;
  for (const t of rows) {
    const schedule = scheduleSchema.safeParse(t.schedule);
    const slot = new Date(t.nextRunAt!);
    const next = schedule.success
      ? nextRunAt(schedule.data, new Date(Math.max(now.getTime(), slot.getTime())))
      : null;
    // Compare-and-set: only one tick moves this slot forward and fires it.
    const claimed = await deps.privileged.query(
      `update public.automation_triggers set next_run_at = $3, last_fired_at = now()
       where id = $1 and next_run_at = $2 returning id`,
      [t.id, t.nextRunAt, next?.toISOString() ?? null],
    );
    if (claimed.rows.length === 0 || !schedule.success) continue;
    const outcome = await start(deps, t, {
      kind: "schedule",
      dedupKey: `schedule:${t.id}:${slot.toISOString()}`,
      depth: 0,
      payload: { scheduledAt: slot.toISOString(), event: "schedule" },
    });
    if (outcome === "started") fired++;
    // A passing failure puts the slot back, so the next tick fires it (unless it is long past).
    if (outcome === "retry" && now.getTime() - slot.getTime() < RETRY_WINDOW_MS)
      await deps.privileged.query(
        `update public.automation_triggers set next_run_at = $2
         where id = $1 and next_run_at is not distinct from $3`,
        [t.id, t.nextRunAt, next?.toISOString() ?? null],
      );
  }
  return fired;
}

interface EventRow {
  id: string;
  organisationId: string;
  projectId: string | null;
  eventType: EventType;
  payload: Record<string, unknown>;
  origin: string;
  /** Older than the retry window: dispatched (dropped) even if a trigger still fails. */
  stale: boolean;
}

/** Depth and workflow of the run that caused an event, if a run did (loop prevention, D-056). */
async function causedBy(deps: WorkflowDeps, event: EventRow) {
  const fromOrigin = /^wf:([0-9a-f-]{36})/.exec(event.origin)?.[1];
  const workflowRunId =
    fromOrigin ??
    (typeof event.payload.workflowRunId === "string" ? event.payload.workflowRunId : null);
  let depth = typeof event.payload.depth === "number" ? event.payload.depth : 0;
  let workflowId: string | null = null;
  if (workflowRunId) {
    const r = (
      await deps.privileged.query<{ workflowId: string; depth: number }>(
        `select workflow_id as "workflowId", depth from public.workflow_runs where id = $1`,
        [workflowRunId],
      )
    ).rows[0];
    if (r) {
      workflowId = r.workflowId;
      depth = Math.max(depth, r.depth);
    }
  }
  const caused = !!workflowRunId || event.eventType.startsWith("agent_run.");
  return { depth: caused ? depth + 1 : 0, workflowId };
}

export async function dispatchEvents(deps: WorkflowDeps, limit = 100) {
  const { rows: events } = await deps.privileged.query<EventRow>(
    `select id, organisation_id as "organisationId", project_id as "projectId", event_type as "eventType",
       payload, origin, created_at < now() - make_interval(secs => ${RETRY_WINDOW_MS / 1000}) as stale
       from public.event_outbox where dispatched_at is null order by created_at limit $1`,
    [limit],
  );
  let started = 0;
  for (const event of events) {
    let retry = false;
    if (event.projectId) {
      const { rows: triggers } = await deps.privileged.query<TriggerRow>(
        `${TRIGGER_SQL} where t.kind = 'event' and t.organisation_id = $1 and t.project_id = $2 and t.event_type = $3`,
        [event.organisationId, event.projectId, event.eventType],
      );
      if (triggers.length > 0) {
        const cause = await causedBy(deps, event);
        for (const t of triggers) {
          if (cause.depth > MAX_EVENT_DEPTH) continue;
          if (t.workflowId && t.workflowId === cause.workflowId) continue;
          if (t.agentId && event.payload.agentId === t.agentId) continue;
          if (!eventMatches(t.filters ?? {}, event.payload)) continue;
          const outcome = await start(deps, t, {
            kind: "event",
            dedupKey: `event:${event.id}:${t.id}`,
            eventId: event.id,
            depth: cause.depth,
            payload: { event: event.eventType, ...event.payload },
          });
          if (outcome === "started") started++;
          if (outcome === "retry") retry = true;
        }
      }
    }
    // Left for the next tick after a passing failure; triggers that did start are deduplicated.
    if (retry && !event.stale) continue;
    await deps.privileged.query(
      "update public.event_outbox set dispatched_at = now() where id = $1",
      [event.id],
    );
  }
  return { events: events.length, started };
}

/** Automation approvals past their expiry end their runs safely (D-054). */
export async function expireApprovals(deps: WorkflowDeps) {
  const tools = await deps.privileged.transaction(async (tx) => {
    const { rows } = await tx.query<{ executionId: string }>(
      `update public.approval_requests set status = 'expired'
       where status = 'pending' and expires_at <= now() and (agent_run_id is not null or workflow_run_id is not null)
       returning execution_id as "executionId"`,
    );
    for (const r of rows) {
      await tx.query(
        `update public.mcp_executions set status = 'cancelled', error_code = 'APPROVAL_EXPIRED',
           error_message = 'The approval request expired.', finished_at = now()
         where id = $1 and status = 'awaiting_approval'`,
        [r.executionId],
      );
    }
    return rows.length;
  });
  const { rows } = await deps.privileged.query(
    `update public.workflow_approvals set status = 'expired' where status = 'pending' and expires_at <= now()
     returning id`,
  );
  return tools + rows.length;
}

/** Runs whose job was lost, that can move again, or that a crash left behind. */
export async function resumeRuns(deps: WorkflowDeps) {
  const { rows: agents } = await deps.privileged.query<{ id: string }>(
    `select r.id from public.agent_runs r
     left join public.approval_requests a on a.id = r.pending_approval_id
     where (r.status = 'queued' and r.updated_at < now() - interval '30 seconds')
        or (r.status = 'running' and r.heartbeat_at < now() - interval '10 minutes')
        or (r.status = 'awaiting_approval' and (a.id is null or a.status <> 'pending' or a.expires_at <= now()))
        or (r.status = 'cancelled' and (r.checkpoint is not null or r.pending_approval_id is not null))
     order by r.updated_at limit 50`,
  );
  for (const { id } of agents) await deps.enqueue({ name: "agent.run", id });

  const { rows: workflows } = await deps.privileged.query<{ id: string }>(
    `select r.id from public.workflow_runs r
     where ((r.status = 'queued' and r.updated_at < now() - interval '30 seconds')
        or (r.status = 'running' and r.lease_until < now())
        or (r.status in ('waiting', 'awaiting_approval') and exists (
          select 1 from public.workflow_run_steps s
          left join public.agent_runs ar on ar.id = s.agent_run_id
          left join public.investigations i on i.id = s.investigation_id
          left join public.approval_requests ap on ap.id = s.approval_request_id
          left join public.workflow_approvals wa on wa.id = s.workflow_approval_id
          where s.run_id = r.id and s.status in ('waiting', 'awaiting_approval', 'running') and (
            (s.resume_at is not null and s.resume_at <= now())
            or ar.status in ('completed', 'failed', 'timed_out', 'cancelled')
            or i.status in ('completed', 'failed', 'cancelled')
            or (ap.id is not null and ap.status <> 'pending')
            or (wa.id is not null and wa.status <> 'pending')
            or s.status = 'running')))
        or (r.status = 'cancelled' and (
          exists (select 1 from public.workflow_approvals wa where wa.run_id = r.id and wa.status = 'pending')
          or exists (select 1 from public.agent_runs ar where ar.workflow_run_id = r.id
                     and ar.status in ('queued', 'running', 'awaiting_approval')))))
       and (r.lease_until is null or r.lease_until < now())
     order by r.updated_at limit 50`,
  );
  for (const { id } of workflows) await deps.enqueue({ name: "workflow.advance", id });
  return { agents: agents.length, workflows: workflows.length };
}

/** Each step runs even when an earlier one fails, so recovery never waits on dispatch (W-2). */
export async function automationTick(deps: WorkflowDeps, now = new Date()) {
  const errors: unknown[] = [];
  const step = async <T>(fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn();
    } catch (error) {
      errors.push(error);
      return null;
    }
  };
  const expired = await step(() => expireApprovals(deps));
  const scheduled = await step(() => fireSchedules(deps, now));
  const events = await step(() => dispatchEvents(deps));
  const resumed = await step(() => resumeRuns(deps));
  if (errors.length > 0)
    throw new AggregateError(
      errors,
      `automation tick: ${errors.map((e) => (e instanceof Error ? e.message : String(e))).join("; ")}`.slice(
        0,
        500,
      ),
    );
  return { expired, scheduled, events, resumed };
}
