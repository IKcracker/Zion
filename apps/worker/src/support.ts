import {
  classifyTicket,
  deliverDraft,
  openPullRequest,
  runInvestigation,
  SUPPORT_JOB_ATTEMPTS,
  type SupportDeps,
} from "@zion/support";
import { UnrecoverableError, type Job, type Queue } from "bullmq";
import type { HandlerMap } from "./processors";

/**
 * Support jobs (ZION-073, ZION-074, ZION-080, ZION-083). Reads, retrieval and tool calls run as
 * the requesting person; results and delivery state are written privileged, scoped to one record
 * (see @zion/support). Every handler claims its row by status, so duplicate jobs do nothing.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const idOf = (job: Job, key = "id") => {
  const value = (job.data as Record<string, unknown>)[key];
  if (typeof value !== "string" || !UUID.test(value))
    throw new UnrecoverableError(`Job has no valid ${key}.`);
  return value;
};

export function supportHandlers(
  deps: SupportDeps,
  queues: { investigation: Queue; sync: Queue },
): { investigation: HandlerMap; sync: HandlerMap } {
  return {
    investigation: {
      "investigation.run": (job) =>
        runInvestigation(deps, idOf(job), {
          finalAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
        }),
      "ticket.classify": (job) => classifyTicket(deps, idOf(job), idOf(job, "actorId")),
      "support.sweep": () => requeueStalled(deps, queues),
    },
    sync: {
      "draft.deliver": (job) => deliverDraft(deps, idOf(job)),
      "proposal.open_pr": (job) => openPullRequest(deps, idOf(job)),
    },
  };
}

/**
 * Work whose job was lost (API restarted, Redis briefly down) is queued again. Investigations left
 * "running" by a crashed worker are reclaimed by the run itself after 15 minutes.
 */
export async function requeueStalled(
  deps: Pick<SupportDeps, "privileged">,
  queues: { investigation: Queue; sync: Queue },
) {
  const { rows: investigations } = await deps.privileged.query<{ id: string }>(
    `select id from public.investigations
     where (status = 'queued' and updated_at < now() - interval '5 minutes')
        or (status = 'running' and started_at < now() - interval '15 minutes')
     order by created_at limit 20`,
  );
  for (const { id } of investigations) {
    await queues.investigation.add(
      "investigation.run",
      { id },
      { attempts: SUPPORT_JOB_ATTEMPTS["investigation.run"] },
    );
  }
  const { rows: proposals } = await deps.privileged.query<{ id: string }>(
    `select p.id from public.code_change_proposals p
     where p.status = 'approved' and p.updated_at < now() - interval '5 minutes'
       and exists (select 1 from public.integrations i where i.project_id = p.project_id
                   and i.kind = 'github' and i.status = 'active')
     order by p.updated_at limit 20`,
  );
  for (const { id } of proposals) {
    await queues.sync.add("proposal.open_pr", { id }, { attempts: 1 });
  }
  return { investigations: investigations.length, proposals: proposals.length };
}
