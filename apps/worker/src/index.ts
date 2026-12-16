import {
  baseServerEnvSchema,
  hostSchema,
  optionalUrl,
  parseEnv,
  portSchema,
  z,
} from "@zion/config";
import { createProvider } from "@zion/ai";
import {
  createPool,
  createPrivilegedDatabase,
  createScopedDatabase,
  postgresCheck,
} from "@zion/database";
import { mcpEnvShape, mcpRuntime } from "@zion/mcp/env";
import { closeOnSignals, createServer } from "@zion/http";
import { createQueue, createRedis, redisCheck } from "@zion/queue";
import { Worker } from "bullmq";
import { knowledgeHandlers } from "./knowledge";
import { supportHandlers } from "./support";
import { dispatch, mcpHandlers, registry } from "./processors";

const env = parseEnv(
  baseServerEnvSchema.extend({
    REDIS_URL: z.url().default("redis://localhost:6379"),
    WORKER_HEALTH_HOST: hostSchema(),
    WORKER_HEALTH_PORT: portSchema(4200),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
    DATABASE_URL: optionalUrl,
    MCP_HEALTH_INTERVAL_SECONDS: z.coerce.number().int().min(30).max(86400).default(300),
    /** Development only: index with the simulated embedder when the organisation has it active. */
    ZION_ENABLE_SIMULATED_AI: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    ...mcpEnvShape,
  }),
);

const connection = createRedis(env.REDIS_URL);
const pool = env.DATABASE_URL ? createPool(env.DATABASE_URL, { max: 4 }) : undefined;
const ingestionQueue = pool ? createQueue("knowledge-ingestion", connection) : undefined;
const investigationQueue = pool ? createQueue("ticket-investigation", connection) : undefined;
const syncQueue = pool ? createQueue("integration-sync", connection) : undefined;
const simulatedEnabled = env.ZION_ENABLE_SIMULATED_AI && env.NODE_ENV !== "production";
if (pool && ingestionQueue && investigationQueue && syncQueue) {
  // Privileged worker: explicit per-record scope in mcp-health.ts and @zion/knowledge (no RLS).
  const runtime = mcpRuntime(env);
  registry["mcp-health"] = mcpHandlers({ pool, vault: runtime.vault, fetch: runtime.fetch });
  registry["knowledge-ingestion"] = knowledgeHandlers({
    db: createPrivilegedDatabase(pool),
    queue: ingestionQueue,
    vault: runtime.vault,
    simulatedEnabled,
  });
  // Support (D-044): reads and tool calls run as the requesting person under RLS; results are
  // written privileged and scoped to the claimed record.
  const scoped = createScopedDatabase(pool);
  const support = supportHandlers(
    {
      db: scoped,
      privileged: createPrivilegedDatabase(pool),
      vault: runtime.vault,
      mcp: { db: scoped, vault: runtime.vault, fetch: runtime.fetch },
      createProvider,
      simulatedEnabled,
    },
    { investigation: investigationQueue, sync: syncQueue },
  );
  registry["ticket-investigation"] = support.investigation;
  registry["integration-sync"] = support.sync;
}

const health = await createServer({
  service: "worker",
  version: "0.1.0",
  logLevel: env.LOG_LEVEL,
  healthChecks: { redis: redisCheck(connection), database: pool ? postgresCheck(pool) : null },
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

const healthQueue = pool ? createQueue("mcp-health", connection) : undefined;
if (healthQueue) {
  await healthQueue.upsertJobScheduler(
    "mcp.health_sweep",
    { every: env.MCP_HEALTH_INTERVAL_SECONDS * 1000 },
    { name: "mcp.health_sweep", opts: { attempts: 1 } },
  );
}
await ingestionQueue?.upsertJobScheduler(
  "knowledge.sweep",
  { every: 2 * 60 * 1000 },
  { name: "knowledge.sweep", opts: { attempts: 1 } },
);

await investigationQueue?.upsertJobScheduler(
  "support.sweep",
  { every: 5 * 60 * 1000 },
  { name: "support.sweep", opts: { attempts: 1 } },
);

closeOnSignals(health, async () => {
  await Promise.all(workers.map((worker) => worker.close()));
  await healthQueue?.close();
  await ingestionQueue?.close();
  await investigationQueue?.close();
  await syncQueue?.close();
  await pool?.end();
  connection.disconnect();
});
await health.listen({ host: env.WORKER_HEALTH_HOST, port: env.WORKER_HEALTH_PORT });
