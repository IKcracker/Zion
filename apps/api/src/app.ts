import { AUTOMATION_JOB_ATTEMPTS, AUTOMATION_JOB_QUEUE } from "@zion/agents";
import { createProvider, type AIServiceDeps } from "@zion/ai";
import { billingRuntime, type BillingRuntime } from "@zion/billing";
import { createTokenVerifier, TokenError, type TokenVerifier } from "@zion/auth";
import {
  createPool,
  createPrivilegedDatabase,
  createScopedDatabase,
  postgresCheck,
  type PrivilegedDatabase,
  type ScopedDatabase,
} from "@zion/database";
import {
  createRateLimiter,
  createServer,
  createSharedRateLimiter,
  HttpError,
  ok,
  redisCounterStore,
  unauthenticated,
  type RateLimiter,
} from "@zion/http";
import { mcpRuntime } from "@zion/mcp/env";
import { OPERATIONS_JOB_QUEUE } from "@zion/operations";
import { createQueue, createRedis, redisCheck } from "@zion/queue";
import { SUPPORT_JOB_ATTEMPTS, SUPPORT_JOB_QUEUE } from "@zion/support";
import type { FastifyReply } from "fastify";
import type { ApiEnv } from "./env";
import type { ApiDeps } from "./lib/context";
import { mapDatabaseError } from "./lib/db-errors";
import { clientRoutes } from "./routes/clients";
import { organisationRoutes } from "./routes/organisations";
import { aiRoutes } from "./routes/ai";
import { automationRoutes } from "./routes/automation";
import { billingRoutes, billingWebhookRoutes, publicRoutes } from "./routes/billing";
import { knowledgeRoutes } from "./routes/knowledge";
import { mcpRoutes } from "./routes/mcp";
import { privacyRoutes } from "./routes/privacy";
import { projectRoutes } from "./routes/projects";
import { reportRoutes } from "./routes/reports";
import { supportRoutes } from "./routes/support";
import { webhookRoutes } from "./routes/webhooks";

export const API_VERSION = "0.8.0";

export interface BuildApiOptions {
  logging?: boolean;
  /** Injected in tests (PGlite); otherwise built from DATABASE_URL. */
  db?: ScopedDatabase;
  /** Injected in tests; otherwise built from SUPABASE_URL / SUPABASE_JWT_SECRET. */
  verifyToken?: TokenVerifier;
  /** Injected in tests (e.g. a fetch that reaches the in-process synthetic server). */
  mcp?: Partial<ReturnType<typeof mcpRuntime>>;
  /** Injected in tests: deterministic providers and the simulated-provider switch. */
  ai?: Partial<Pick<AIServiceDeps, "createProvider" | "simulatedEnabled" | "createEmbedder">>;
  /** Injected in tests: run ingestion inline instead of through Redis. */
  knowledge?: ApiDeps["knowledge"];
  /** Injected in tests: record support jobs instead of queueing them; fake GitHub / Zoho. */
  support?: Partial<ApiDeps["support"]>;
  /** Injected in tests: record agent and workflow jobs instead of queueing them. */
  automation?: ApiDeps["automation"];
  /** Injected in tests (PGlite); otherwise built from DATABASE_URL. Used only by webhooks. */
  privileged?: PrivilegedDatabase;
  /** Injected in tests: providers and the checkout provider (default: from the environment). */
  billing?: BillingRuntime;
  /** Injected in tests: record operations jobs instead of queueing them. */
  operations?: ApiDeps["operations"];
  /** Tests: sees every route as it is registered (the cross-tenant sweep, ZION-111). */
  onRoute?: (route: { method: string | string[]; url: string }) => void;
}

const notConfigured = (what: string) =>
  new HttpError(503, "SERVICE_UNAVAILABLE", `${what} is not configured on this server.`, {
    retryable: true,
  });

/** Stand-in when DATABASE_URL is unset: data routes answer 503 instead of crashing at boot. */
const unconfiguredDb: ScopedDatabase = {
  asUser: () => Promise.reject(notConfigured("The database")),
  ping: () => Promise.reject(notConfigured("The database")),
  close: async () => {},
};

export async function buildApi(env: ApiEnv, options: BuildApiOptions = {}) {
  const pool = !options.db && env.DATABASE_URL ? createPool(env.DATABASE_URL) : undefined;
  const db = options.db ?? (pool ? createScopedDatabase(pool) : undefined);
  const redis = env.REDIS_URL ? createRedis(env.REDIS_URL) : undefined;
  const verifyToken =
    options.verifyToken ??
    (env.SUPABASE_URL || env.SUPABASE_JWT_SECRET
      ? createTokenVerifier({ supabaseUrl: env.SUPABASE_URL, jwtSecret: env.SUPABASE_JWT_SECRET })
      : undefined);

  const app = await createServer({
    service: "api",
    version: API_VERSION,
    logLevel: env.LOG_LEVEL,
    logging: options.logging,
    corsOrigins: env.CORS_ORIGINS,
    mapError: mapDatabaseError,
    trustProxyHops: env.TRUST_PROXY_HOPS,
    metrics: { token: env.METRICS_TOKEN },
    healthChecks: {
      database: pool ? postgresCheck(pool) : db ? () => db.ping() : null,
      redis: redis ? redisCheck(redis) : null,
    },
  });

  if (options.onRoute) {
    const listener = options.onRoute;
    app.addHook("onRoute", (route) => listener({ method: route.method, url: route.url }));
  }

  const ingestionQueue = redis ? createQueue("knowledge-ingestion", redis) : undefined;
  const knowledge: ApiDeps["knowledge"] = options.knowledge ?? {
    async enqueue(jobId) {
      if (!ingestionQueue) return false;
      await ingestionQueue.add("knowledge.ingest", { jobId }, { jobId });
      return true;
    },
  };

  // Support jobs carry ids only; handlers claim rows by status, so no custom job id is needed.
  const supportQueues = redis
    ? {
        "ticket-investigation": createQueue("ticket-investigation", redis),
        "integration-sync": createQueue("integration-sync", redis),
      }
    : undefined;
  const support: ApiDeps["support"] = {
    enqueue:
      options.support?.enqueue ??
      (async ({ name, ...data }) => {
        if (!supportQueues) return false;
        await supportQueues[SUPPORT_JOB_QUEUE[name]].add(name, data, {
          attempts: SUPPORT_JOB_ATTEMPTS[name],
        });
        return true;
      }),
    http: options.support?.http,
  };
  // Agent and workflow jobs carry ids only; handlers claim runs by status and lease (D-057).
  const automationQueues = redis
    ? {
        "ai-execution": createQueue("ai-execution", redis),
        "workflow-execution": createQueue("workflow-execution", redis),
      }
    : undefined;
  const automation: ApiDeps["automation"] = options.automation ?? {
    async enqueue({ name, id }) {
      if (!automationQueues) return false;
      await automationQueues[AUTOMATION_JOB_QUEUE[name]].add(
        name,
        { id },
        {
          attempts: AUTOMATION_JOB_ATTEMPTS[name],
          backoff: { type: "exponential", delay: 5000 },
        },
      );
      return true;
    },
  };
  // Data exports carry the export id as job id, so a repeated request cannot queue it twice.
  const operationsQueues = redis ? { maintenance: createQueue("maintenance", redis) } : undefined;
  const operations: ApiDeps["operations"] = options.operations ?? {
    async enqueue(job) {
      if (!operationsQueues || OPERATIONS_JOB_QUEUE[job.name] !== "maintenance") return false;
      await operationsQueues.maintenance.add(job.name, "id" in job ? { id: job.id } : {}, {
        // BullMQ refuses ":" in custom job ids.
        jobId: "id" in job ? `${job.name}-${job.id}` : undefined,
        attempts: 3,
        backoff: { type: "exponential", delay: 10_000 },
      });
      return true;
    },
  };
  const billing = options.billing ?? billingRuntime(env);
  const privileged = options.privileged ?? (pool ? createPrivilegedDatabase(pool) : null);
  const runtime = { ...mcpRuntime(env), ...options.mcp };
  // Request limits (ZION-111, ZION-122): per signed-in person, and per client address on routes
  // without a session. Shared through Redis when there is one; edge limits are still the first line.
  const store = redis ? redisCounterStore(redis) : null;
  let lastFallbackLog = 0;
  const limiterFor = (scope: string, limit: number): RateLimiter | null =>
    limit <= 0
      ? null
      : store
        ? createSharedRateLimiter({
            limit,
            store,
            scope,
            onFallback(error) {
              if (Date.now() - lastFallbackLog < 60_000) return;
              lastFallbackLog = Date.now();
              app.log.warn({ err: error }, "rate limit store unavailable; counting per instance");
            },
          })
        : createRateLimiter({ limit });
  const limiter = limiterFor("user", env.API_RATE_LIMIT_PER_MINUTE);
  const publicLimiter = limiterFor("ip", env.API_PUBLIC_RATE_LIMIT_PER_MINUTE);
  const enforce = async (which: RateLimiter | null, key: string, reply: FastifyReply) => {
    const limit = await which?.hit(key);
    if (limit && !limit.allowed) {
      reply.header("retry-after", String(limit.retryAfterSeconds));
      throw new HttpError(429, "RATE_LIMITED", "Too many requests. Try again shortly.", {
        retryable: true,
      });
    }
  };

  app.addHook("onClose", async () => {
    await ingestionQueue?.close();
    await supportQueues?.["ticket-investigation"].close();
    await supportQueues?.["integration-sync"].close();
    await automationQueues?.["ai-execution"].close();
    await automationQueues?.["workflow-execution"].close();
    await operationsQueues?.maintenance.close();
    await pool?.end();
    redis?.disconnect();
  });

  await app.register(
    async (v1) => {
      v1.get("/", async (request) =>
        ok(request, { name: "zion-api", apiVersion: "v1", version: API_VERSION }),
      );

      // Routes without a session are limited by client address before any work is done.
      await v1.register(async (open) => {
        open.addHook("onRequest", async (request, reply) => {
          await enforce(publicLimiter, request.ip, reply);
        });
        // Ticket webhooks authenticate by signature, not by a session (D-043).
        await open.register(async (hooks) => {
          await webhookRoutes(hooks, { privileged, vault: runtime.vault, support });
        });
        // Payment provider webhooks (signature) and public plan and sign-up information.
        await open.register(async (hooks) => {
          await billingWebhookRoutes(hooks, { privileged, billing });
        });
        await publicRoutes(open, { privileged, billing });
      });

      // Everything else under /api/v1 requires a verified Supabase access token.
      await v1.register(async (secured) => {
        secured.addHook("onRequest", async (request, reply) => {
          if (!verifyToken) throw notConfigured("Authentication");
          const header = request.headers.authorization;
          const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined;
          if (!token) throw unauthenticated();
          try {
            const user = await verifyToken(token);
            request.caller = { ...user, requestId: request.id };
          } catch (error) {
            if (error instanceof TokenError) throw unauthenticated("Invalid or expired session.");
            throw error;
          }
          await enforce(limiter, request.caller.userId, reply);
        });
        const scopedDb = db ?? unconfiguredDb;
        const deps: ApiDeps = {
          db: scopedDb,
          verifyToken: verifyToken ?? (async () => Promise.reject(notConfigured("Authentication"))),
          mcp: { db: scopedDb, vault: runtime.vault, fetch: runtime.fetch, egress: runtime.egress },
          mcpTokenSecret: env.ZION_MCP_TOKEN_SECRET,
          mcpGatewayUrl: env.ZION_MCP_GATEWAY_URL,
          ai: {
            db: scopedDb,
            vault: runtime.vault,
            mcp: { db: scopedDb, vault: runtime.vault, fetch: runtime.fetch },
            createProvider: options.ai?.createProvider ?? createProvider,
            simulatedEnabled:
              options.ai?.simulatedEnabled ??
              (env.ZION_ENABLE_SIMULATED_AI && env.NODE_ENV !== "production"),
            createEmbedder: options.ai?.createEmbedder,
          },
          knowledge,
          support,
          automation,
          privileged,
          billing,
          operations,
        };
        await organisationRoutes(secured, deps);
        await clientRoutes(secured, deps);
        await projectRoutes(secured, deps);
        await mcpRoutes(secured, deps);
        await aiRoutes(secured, deps);
        await knowledgeRoutes(secured, deps);
        await supportRoutes(secured, deps);
        await automationRoutes(secured, deps);
        await billingRoutes(secured, deps);
        await reportRoutes(secured, deps);
        await privacyRoutes(secured, deps);
      });
    },
    { prefix: "/api/v1" },
  );

  return app;
}
