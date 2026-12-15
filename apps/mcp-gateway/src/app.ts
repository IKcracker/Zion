import { baseServerEnvSchema, hostSchema, optionalUrl, parseEnv, portSchema } from "@zion/config";
import { createPool, postgresCheck } from "@zion/database";
import { createServer } from "@zion/http";

export const GATEWAY_VERSION = "0.1.0";

export const gatewayEnvSchema = baseServerEnvSchema.extend({
  MCP_GATEWAY_HOST: hostSchema(),
  MCP_GATEWAY_PORT: portSchema(4100),
  DATABASE_URL: optionalUrl,
});
export type GatewayEnv = ReturnType<typeof loadGatewayEnv>;
export const loadGatewayEnv = (source?: Record<string, string | undefined>) =>
  parseEnv(gatewayEnvSchema, source);

/**
 * MCP gateway service. Phase 0 provides the process, health and shared HTTP foundation only.
 * The MCP protocol endpoints (/mcp, /projects/:projectId/mcp) arrive with ZION-036 and must go
 * through the central policy engine (ZION-034) — do not add tool execution paths that bypass it.
 */
export async function buildGateway(env: GatewayEnv, options: { logging?: boolean } = {}) {
  const pool = env.DATABASE_URL ? createPool(env.DATABASE_URL) : undefined;
  const app = await createServer({
    service: "mcp-gateway",
    version: GATEWAY_VERSION,
    logLevel: env.LOG_LEVEL,
    logging: options.logging,
    healthChecks: { database: pool ? postgresCheck(pool) : null },
  });
  app.addHook("onClose", async () => {
    await pool?.end();
  });
  return app;
}
