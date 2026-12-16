import { z } from "zod";

export const nodeEnvSchema = z.enum(["development", "test", "production"]).default("development");
export const logLevelSchema = z
  .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
  .default("info");

/** Port coercion shared by every service. */
export const portSchema = (fallback: number) =>
  z.coerce.number().int().min(1).max(65535).default(fallback);

/** Bind address (0.0.0.0, localhost, ::). */
export const hostSchema = (fallback = "0.0.0.0") => z.string().min(1).default(fallback);

/** Comma-separated list → string[] (empty entries dropped). */
export const csvSchema = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((value) =>
      value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    );

/** Empty strings in .env files mean "unset". */
export const optionalUrl = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.url().optional(),
);

/** Settings every server process shares. */
export const baseServerEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  LOG_LEVEL: logLevelSchema,
  /** Bearer token for GET /metrics on each service. Unset: there is no metrics route. */
  METRICS_TOKEN: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(24).optional()),
  /** Proxies in front of the service (0 locally). Decides which address counts as the client. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
});

export class EnvValidationError extends Error {
  override name = "EnvValidationError";
}

/**
 * Validate configuration at process start. Fails fast with field names and reasons only —
 * values are never echoed because they may contain secrets.
 */
export function parseEnv<T extends z.ZodType>(
  schema: T,
  source: Record<string, string | undefined> = process.env,
): z.infer<T> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new EnvValidationError(`Invalid environment configuration:\n${issues}`);
  }
  return result.data;
}

export { z };
