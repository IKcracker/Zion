import { pino, type Logger, type LoggerOptions } from "pino";

export type { Logger };

/**
 * Field paths that must never reach log output. Applied to every service logger.
 * Extend here (not per service) so redaction stays consistent across REST, MCP and workers.
 */
export const REDACT_PATHS = [
  "password",
  "token",
  "accessToken",
  "refreshToken",
  "apiKey",
  "secret",
  "clientSecret",
  "authorization",
  "cookie",
  "*.password",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "*.apiKey",
  "*.secret",
  "*.clientSecret",
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
];

export interface CreateLoggerOptions {
  service: string;
  level?: LoggerOptions["level"];
}

export function loggerOptions({ service, level = "info" }: CreateLoggerOptions): LoggerOptions {
  return {
    level,
    base: { service },
    redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
    timestamp: pino.stdTimeFunctions.isoTime,
  };
}

export function createLogger(options: CreateLoggerOptions): Logger {
  return pino(loggerOptions(options));
}
