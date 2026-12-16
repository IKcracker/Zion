import {
  baseServerEnvSchema,
  csvSchema,
  hostSchema,
  optionalUrl,
  parseEnv,
  portSchema,
  z,
} from "@zion/config";
import { billingEnvShape } from "@zion/billing";
import { mcpEnvShape } from "@zion/mcp/env";

export const apiEnvSchema = baseServerEnvSchema.extend({
  API_HOST: hostSchema(),
  API_PORT: portSchema(4000),
  /**
   * Requests per minute per signed-in person; 0 turns the limit off. Counted in Redis when it is
   * configured, so the limit holds across API instances; per instance otherwise.
   */
  API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(0).max(100_000).default(600),
  /** Requests per minute per client address on routes without a session (webhooks, public info). */
  API_PUBLIC_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(0).max(100_000).default(300),
  CORS_ORIGINS: csvSchema("http://localhost:3000"),
  DATABASE_URL: optionalUrl,
  REDIS_URL: optionalUrl,
  /** Supabase project URL — enables JWKS token verification and the issuer check. */
  SUPABASE_URL: optionalUrl,
  /** Legacy HS256 JWT secret (local Supabase). Server-only. */
  SUPABASE_JWT_SECRET: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.string().min(32).optional(),
  ),
  ...mcpEnvShape,
  ...billingEnvShape,
  /** Development only: offers the deterministic simulated AI provider (ignored in production). */
  ZION_ENABLE_SIMULATED_AI: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

export type ApiEnv = ReturnType<typeof loadApiEnv>;
export const loadApiEnv = (source?: Record<string, string | undefined>) =>
  parseEnv(apiEnvSchema, source);
