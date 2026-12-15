import { createPool, postgresCheck, type Pool } from "@zion/database";
import { createServer, ok } from "@zion/http";
import { createRedis, redisCheck } from "@zion/queue";
import type { ApiEnv } from "./env";

export const API_VERSION = "0.1.0";

/** Builds the REST API. Feature route modules register under /api/v1 as their phase lands. */
export async function buildApi(env: ApiEnv, options: { logging?: boolean } = {}) {
  const pool: Pool | undefined = env.DATABASE_URL ? createPool(env.DATABASE_URL) : undefined;
  const redis = env.REDIS_URL ? createRedis(env.REDIS_URL) : undefined;

  const app = await createServer({
    service: "api",
    version: API_VERSION,
    logLevel: env.LOG_LEVEL,
    logging: options.logging,
    corsOrigins: env.CORS_ORIGINS,
    healthChecks: {
      database: pool ? postgresCheck(pool) : null,
      redis: redis ? redisCheck(redis) : null,
    },
  });

  app.addHook("onClose", async () => {
    await pool?.end();
    redis?.disconnect();
  });

  await app.register(
    async (v1) => {
      v1.get("/", async (request) =>
        ok(request, { name: "zion-api", apiVersion: "v1", version: API_VERSION }),
      );
    },
    { prefix: "/api/v1" },
  );

  return app;
}
