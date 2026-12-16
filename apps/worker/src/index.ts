import {
  baseServerEnvSchema,
  hostSchema,
  optionalUrl,
  parseEnv,
  portSchema,
  z,
} from "@zion/config";
import { createProvider } from "@zion/ai";
import { billingEnvShape, billingRuntime } from "@zion/billing";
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
import { automationDeps, automationHandlers } from "./automation";
import { commercialHandlers } from "./commercial";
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
    ...billingEnvShape,
  }),
);

const connection = createRedis(env.REDIS_URL);
const pool = env.DATABASE_URL ? createPool(env.DATABASE_URL, { max: 4 }) : undefined;
const ingestionQueue = pool ? createQueue("knowledge-ingestion", connection) : undefined;
const investigationQueue = pool ? createQueue("ticket-investigation", connection) : undefined;
const syncQueue = pool ? createQueue("integration-sync", connection) : undefined;
const agentQueue = pool ? createQueue("ai-execution", connection) : undefined;
const workflowQueue = pool ? createQueue("workflow-execution", connection) : undefined;
const reportQueue = pool ? createQueue("scheduled-reports", connection) : undefined;
const billingQueue = pool ? createQueue("billing-events", connection) : undefined;
const maintenanceQueue = pool ? createQueue("maintenance", connection) : undefined;
const simulatedEnabled = env.ZION_ENABLE_SIMULATED_AI && env.NODE_ENV !== "production";
if (pool && ingestionQueue && investigationQueue && syncQueue && agentQueue && workflowQueue) {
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
  const supportDeps = {
    db: scoped,
    privileged: createPrivilegedDatabase(pool),
    vault: runtime.vault,
    mcp: { db: scoped, vault: runtime.vault, fetch: runtime.fetch },
    createProvider,
    simulatedEnabled,
  };
  const support = supportHandlers(supportDeps, {
    investigation: investigationQueue,
    sync: syncQueue,
  });
  registry["ticket-investigation"] = support.investigation;
  registry["integration-sync"] = support.sync;
  // Agents and workflows (D-051): same split — act as the run-as person, record state privileged.
  const automation = automationHandlers(
    automationDeps(
      supportDeps,
      {
        "ai-execution": agentQueue,
        "workflow-execution": workflowQueue,
        "ticket-investigation": investigationQueue,
        "integration-sync": syncQueue,
      },
      (problem) => health.log.warn(problem, "automation trigger did not start"),
    ),
  );
  registry["ai-execution"] = automation.agents;
  registry["workflow-execution"] = automation.workflows;
  // Reports, billing housekeeping, retention and exports (D-060 … D-064).
  const commercial = commercialHandlers(supportDeps, billingRuntime(env));
  registry["scheduled-reports"] = commercial.reports;
  registry["billing-events"] = commercial.billing;
  registry["maintenance"] = commercial.maintenance;
}

const health = await createServer({
  service: "worker",
  version: "0.8.0",
  logLevel: env.LOG_LEVEL,
  healthChecks: { redis: redisCheck(connection), database: pool ? postgresCheck(pool) : null },
  metrics: {
    token: env.METRICS_TOKEN,
    // Queue depth by state: the numbers to alert on (waiting growing, failed above zero).
    async gauges() {
      const queues = [
        ingestionQueue,
        investigationQueue,
        syncQueue,
        agentQueue,
        workflowQueue,
        reportQueue,
        billingQueue,
        maintenanceQueue,
        healthQueue,
      ].filter((q) => q !== undefined);
      const counts = await Promise.all(
        queues.map(async (q) => ({
          queue: q.name,
          counts: await q.getJobCounts("waiting", "active", "delayed", "failed"),
        })),
      );
      return [
        {
          name: "zion_queue_jobs",
          help: "Jobs in each queue by state.",
          samples: counts.flatMap(({ queue, counts: c }) =>
            Object.entries(c).map(([state, value]) => ({ labels: { queue, state }, value })),
          ),
        },
      ];
    },
  },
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

await workflowQueue?.upsertJobScheduler(
  "automation.tick",
  { every: 15 * 1000 },
  { name: "automation.tick", opts: { attempts: 1 } },
);

await reportQueue?.upsertJobScheduler(
  "reports.tick",
  { every: 5 * 60 * 1000 },
  { name: "reports.tick", opts: { attempts: 1 } },
);
await billingQueue?.upsertJobScheduler(
  "billing.tick",
  { every: 30 * 60 * 1000 },
  { name: "billing.tick", opts: { attempts: 1 } },
);
await maintenanceQueue?.upsertJobScheduler(
  "maintenance.tick",
  { every: 60 * 60 * 1000 },
  { name: "maintenance.tick", opts: { attempts: 1 } },
);

closeOnSignals(health, async () => {
  await Promise.all(workers.map((worker) => worker.close()));
  await healthQueue?.close();
  await ingestionQueue?.close();
  await investigationQueue?.close();
  await syncQueue?.close();
  await agentQueue?.close();
  await workflowQueue?.close();
  await reportQueue?.close();
  await billingQueue?.close();
  await maintenanceQueue?.close();
  await pool?.end();
  connection.disconnect();
});
await health.listen({ host: env.WORKER_HEALTH_HOST, port: env.WORKER_HEALTH_PORT });
