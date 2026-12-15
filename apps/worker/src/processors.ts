import type { QueueName } from "@zion/types";
import { UnrecoverableError, type Job, type Processor } from "bullmq";
import { sweepConnectionHealth, type HealthSweepDeps } from "./mcp-health";

export type JobHandler = (job: Job) => Promise<unknown>;
export type HandlerMap = Record<string, JobHandler>;

/**
 * Queue → job-name → handler. A queue gets a BullMQ consumer only once it has handlers, so
 * queues for future phases stay idle until their phase registers them here.
 */
export const registry: Partial<Record<QueueName, HandlerMap>> = {
  maintenance: {
    /** Round-trip probe used to verify the queue pipeline end to end. Side-effect free. */
    "maintenance.ping": async (job) => ({ pongAt: new Date().toISOString(), jobId: job.id }),
  },
};

/** Handlers that need a database and MCP runtime (registered only when DATABASE_URL is set). */
export function mcpHandlers(deps: HealthSweepDeps): HandlerMap {
  return { "mcp.health_sweep": () => sweepConnectionHealth(deps) };
}

/** Routes a job to its handler by name. Unknown names fail without retry. */
export function dispatch(handlers: HandlerMap): Processor {
  return async (job) => {
    const handler = handlers[job.name];
    if (!handler) throw new UnrecoverableError(`No handler registered for job "${job.name}"`);
    return handler(job);
  };
}
