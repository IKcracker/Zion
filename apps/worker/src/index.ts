import { baseServerEnvSchema, hostSchema, parseEnv, portSchema, z } from "@zion/config";
import { closeOnSignals, createServer } from "@zion/http";
import { createRedis, redisCheck } from "@zion/queue";
import { Worker } from "bullmq";
import { dispatch, registry } from "./processors";

const env = parseEnv(
  baseServerEnvSchema.extend({
    REDIS_URL: z.url().default("redis://localhost:6379"),
    WORKER_HEALTH_HOST: hostSchema(),
    WORKER_HEALTH_PORT: portSchema(4200),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
  }),
);

const connection = createRedis(env.REDIS_URL);

const health = await createServer({
  service: "worker",
  version: "0.1.0",
  logLevel: env.LOG_LEVEL,
  healthChecks: { redis: redisCheck(connection) },
});

/** Connection errors repeat on every reconnect attempt; log each distinct error once per minute. */
const lastLogged = new Map<string, number>();
function logWorkerError(queue: string, error: Error & { code?: string }) {
  const errors =
    error instanceof AggregateError ? (error.errors as (Error & { code?: string })[]) : [error];
  const reason =
    errors
      .map((e) => e.code ?? e.message)
      .filter(Boolean)
      .join(", ") || error.name;
  const key = `${queue}:${reason}`;
  const now = Date.now();
  if (now - (lastLogged.get(key) ?? 0) < 60_000) return;
  lastLogged.set(key, now);
  health.log.error({ queue, reason }, "worker error (repeats suppressed for 60s)");
}

const workers = Object.entries(registry).map(([queue, handlers]) => {
  const worker = new Worker(queue, dispatch(handlers), {
    connection,
    concurrency: env.WORKER_CONCURRENCY,
  });
  worker.on("failed", (job, error) =>
    health.log.warn(
      { queue, jobId: job?.id, jobName: job?.name, err: error.message },
      "job failed",
    ),
  );
  worker.on("error", (error) => logWorkerError(queue, error));
  return worker;
});

health.log.info({ queues: Object.keys(registry) }, "worker consuming queues");

closeOnSignals(health, async () => {
  await Promise.all(workers.map((worker) => worker.close()));
  connection.disconnect();
});
await health.listen({ host: env.WORKER_HEALTH_HOST, port: env.WORKER_HEALTH_PORT });
