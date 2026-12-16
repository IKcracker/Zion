import {
  AUTOMATION_JOB_ATTEMPTS,
  AUTOMATION_JOB_QUEUE,
  runAgent,
  type AutomationJob,
} from "@zion/agents";
import {
  SUPPORT_JOB_ATTEMPTS,
  SUPPORT_JOB_QUEUE,
  type SupportDeps,
  type SupportJob,
} from "@zion/support";
import { advanceWorkflowRun, automationTick, type WorkflowDeps } from "@zion/workflows";
import { UnrecoverableError, type Job, type Queue } from "bullmq";
import type { HandlerMap } from "./processors";

/**
 * Agents and workflows (ZION-088, ZION-090, ZION-091, ZION-095 … ZION-097). Runs act as their
 * run-as person under RLS; state is written privileged and scoped to the claimed run. Handlers
 * claim by status and lease, so duplicate jobs do nothing (D-057).
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const idOf = (job: Job) => {
  const value = (job.data as Record<string, unknown>).id;
  if (typeof value !== "string" || !UUID.test(value))
    throw new UnrecoverableError("Job has no valid id.");
  return value;
};

export interface AutomationQueues {
  "ai-execution": Queue;
  "workflow-execution": Queue;
  "ticket-investigation": Queue;
  "integration-sync": Queue;
}

export function automationDeps(
  support: SupportDeps,
  queues: AutomationQueues,
  report?: WorkflowDeps["report"],
): WorkflowDeps {
  return {
    ...support,
    report,
    async enqueue({ name, id }: AutomationJob) {
      await queues[AUTOMATION_JOB_QUEUE[name]].add(
        name,
        { id },
        {
          attempts: AUTOMATION_JOB_ATTEMPTS[name],
          backoff: { type: "exponential", delay: 5000 },
        },
      );
    },
    async enqueueSupport({ name, ...data }: SupportJob) {
      await queues[SUPPORT_JOB_QUEUE[name]].add(name, data, {
        attempts: SUPPORT_JOB_ATTEMPTS[name],
      });
    },
  };
}

export function automationHandlers(deps: WorkflowDeps): {
  agents: HandlerMap;
  workflows: HandlerMap;
} {
  return {
    agents: {
      "agent.run": (job) =>
        runAgent(deps, idOf(job), {
          finalAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
        }),
    },
    workflows: {
      "workflow.advance": (job) => advanceWorkflowRun(deps, idOf(job)),
      /** Schedules, events, approval expiry and recovery of lost jobs (every 15 s). */
      "automation.tick": () => automationTick(deps),
    },
  };
}
