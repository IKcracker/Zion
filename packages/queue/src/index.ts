import type { QueueName } from "@zion/types";
import { Queue, type JobsOptions } from "bullmq";
import { Redis } from "ioredis";

export { QUEUE_NAMES, type QueueName } from "@zion/types";

/**
 * Shared Redis connection. BullMQ workers require maxRetriesPerRequest = null so blocking
 * commands survive reconnects.
 */
export function createRedis(url: string): Redis {
  return new Redis(url, { maxRetriesPerRequest: null, enableReadyCheck: true, lazyConnect: false });
}

/** Readiness check for @zion/http health endpoints. */
export const redisCheck = (redis: Redis) => async () => {
  const reply = await redis.ping();
  if (reply !== "PONG") throw new Error(`unexpected PING reply: ${reply}`);
};

/**
 * Defaults for every queue: bounded retries with exponential backoff, and bounded retention so
 * Redis does not grow without limit. Jobs carry IDs, never raw credentials (blueprint §69).
 */
export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: "exponential", delay: 1000 },
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

export function createQueue(name: QueueName, connection: Redis): Queue {
  return new Queue(name, { connection, defaultJobOptions: DEFAULT_JOB_OPTIONS });
}
