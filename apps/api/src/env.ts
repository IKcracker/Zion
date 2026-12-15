import {
  baseServerEnvSchema,
  csvSchema,
  hostSchema,
  optionalUrl,
  parseEnv,
  portSchema,
} from "@zion/config";

export const apiEnvSchema = baseServerEnvSchema.extend({
  API_HOST: hostSchema(),
  API_PORT: portSchema(4000),
  CORS_ORIGINS: csvSchema("http://localhost:3000"),
  DATABASE_URL: optionalUrl,
  REDIS_URL: optionalUrl,
});

export type ApiEnv = ReturnType<typeof loadApiEnv>;
export const loadApiEnv = (source?: Record<string, string | undefined>) =>
  parseEnv(apiEnvSchema, source);
