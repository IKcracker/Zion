import { randomUUID } from "node:crypto";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import { loggerOptions } from "@zion/observability";
import type { ApiErrorBody, ApiSuccess, ErrorCode, HealthReport } from "@zion/types";
import Fastify, { type FastifyError, type FastifyInstance, type FastifyRequest } from "fastify";
import { ZodError } from "zod";
import { HttpError } from "./errors";
import { bearerMatches, createMetrics, type Gauge } from "./metrics";

export * from "./errors";
export * from "./metrics";
export * from "./rate-limit";

/** Returns nothing when healthy; throws when not. `null` means "dependency not configured". */
export type HealthCheck = (() => Promise<void>) | null;

export interface CreateServerOptions {
  service: string;
  version: string;
  logLevel?: string;
  /** false disables logging (tests). */
  logging?: boolean;
  corsOrigins?: string[];
  healthChecks?: Record<string, HealthCheck>;
  healthCheckTimeoutMs?: number;
  bodyLimitBytes?: number;
  /** Translate domain errors (e.g. database errors) into HttpErrors before default handling. */
  mapError?: (error: unknown) => HttpError | undefined;
  /**
   * Proxies in front of the service (load balancer, CDN). With 0 the socket address is the
   * client; with N the client is taken from X-Forwarded-For, N hops back. Getting this wrong
   * either lumps every client into one address or lets a client pick its own.
   */
  trustProxyHops?: number;
  /**
   * Serves GET /metrics (Prometheus text) to callers presenting this bearer token. Without a
   * token there is no metrics route.
   */
  metrics?: { token?: string; gauges?: () => Promise<Gauge[]> | Gauge[] };
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/;
const startedAt = Date.now();

export function ok<T>(
  request: FastifyRequest,
  data: T,
  meta: Record<string, unknown> = {},
): ApiSuccess<T> {
  return { data, meta: { ...meta, requestId: request.id } };
}

function errorBody(
  request: FastifyRequest,
  code: ErrorCode,
  message: string,
  retryable = false,
  details?: unknown,
): ApiErrorBody {
  return {
    error: {
      code,
      message,
      requestId: request.id,
      retryable,
      ...(details === undefined ? {} : { details }),
    },
  };
}

async function runCheck(check: () => Promise<void>, timeoutMs: number) {
  const started = performance.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      check(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
    return { status: "ok" as const, latencyMs: Math.round(performance.now() - started) };
  } catch (error) {
    // Only the error class/message — connection strings must never leak into health output.
    const message =
      error instanceof Error ? error.message.replace(/\w+:\/\/\S+/g, "[url]") : "check failed";
    return {
      status: "error" as const,
      latencyMs: Math.round(performance.now() - started),
      message,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Shared Fastify foundation for every Zion HTTP service (API, MCP gateway, worker health):
 * request correlation IDs, security headers, standard envelopes and health endpoints.
 */
export async function createServer(options: CreateServerOptions): Promise<FastifyInstance> {
  const hops = options.trustProxyHops ?? 0;
  const app = Fastify({
    logger:
      options.logging === false
        ? false
        : loggerOptions({ service: options.service, level: options.logLevel ?? "info" }),
    bodyLimit: options.bodyLimitBytes ?? 1024 * 1024,
    // Trust exactly the configured number of proxy hops, counted from this server outwards.
    trustProxy: hops > 0 ? (_address: string, hop: number) => hop < hops : false,
    genReqId: (req) => {
      const incoming = req.headers["x-request-id"];
      return typeof incoming === "string" && REQUEST_ID_PATTERN.test(incoming)
        ? incoming
        : `req_${randomUUID()}`;
    },
  });

  await app.register(helmet);
  if (options.corsOrigins?.length) {
    await app.register(cors, { origin: options.corsOrigins, credentials: true });
  }

  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send(errorBody(request, "NOT_FOUND", "Route not found."));
  });

  app.setErrorHandler((raw: FastifyError | HttpError | ZodError, request, reply) => {
    const error = (raw instanceof HttpError ? undefined : options.mapError?.(raw)) ?? raw;
    if (error instanceof HttpError) {
      return reply
        .code(error.statusCode)
        .send(errorBody(request, error.code, error.message, error.retryable, error.details));
    }
    if (error instanceof ZodError) {
      const details = error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      }));
      return reply
        .code(400)
        .send(
          errorBody(request, "VALIDATION_FAILED", "Request validation failed.", false, details),
        );
    }
    const status = error.statusCode ?? 500;
    if (status === 429) {
      return reply.code(429).send(errorBody(request, "RATE_LIMITED", "Too many requests.", true));
    }
    if (status >= 400 && status < 500) {
      return reply.code(status).send(errorBody(request, "BAD_REQUEST", error.message));
    }
    request.log.error({ err: error }, "unhandled error");
    return reply
      .code(500)
      .send(errorBody(request, "INTERNAL_ERROR", "An unexpected error occurred.", true));
  });

  const metricsToken = options.metrics?.token;
  if (metricsToken) {
    const metrics = createMetrics(options.service);
    app.addHook("onResponse", async (request, reply) => {
      // The route pattern, never the URL: ids in paths would make one series per record.
      const route = request.routeOptions?.url ?? "unmatched";
      if (route === "/metrics") return;
      metrics.observe(request.method, route, reply.statusCode, reply.elapsedTime / 1000);
    });
    app.addHook("onClose", async () => metrics.close());
    app.get("/metrics", { logLevel: "warn" }, async (request, reply) => {
      if (!bearerMatches(request.headers.authorization, metricsToken)) {
        return reply.code(404).send(errorBody(request, "NOT_FOUND", "Route not found."));
      }
      const gauges = (await options.metrics?.gauges?.()) ?? [];
      return reply
        .header("content-type", "text/plain; version=0.0.4; charset=utf-8")
        .send(metrics.render(gauges));
    });
  }

  // Liveness: the process is up and serving.
  app.get("/health", async (request) =>
    ok(request, {
      service: options.service,
      status: "ok",
      version: options.version,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    }),
  );

  // Readiness: configured dependencies respond. 503 when any configured dependency fails.
  app.get("/health/ready", async (request, reply) => {
    const entries = await Promise.all(
      Object.entries(options.healthChecks ?? {}).map(async ([name, check]) => [
        name,
        check
          ? await runCheck(check, options.healthCheckTimeoutMs ?? 2000)
          : { status: "not_configured" as const },
      ]),
    );
    const checks = Object.fromEntries(entries) as HealthReport["checks"];
    const healthy = Object.values(checks).every((check) => check.status !== "error");
    const report: HealthReport = {
      service: options.service,
      status: healthy ? "ok" : "degraded",
      version: options.version,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      checks,
    };
    return reply.code(healthy ? 200 : 503).send(ok(request, report));
  });

  return app;
}

/** Close the server (and any extra resources) on SIGINT/SIGTERM. */
export function closeOnSignals(
  app: FastifyInstance,
  onClose: () => Promise<void> = async () => {},
) {
  let closing = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, async () => {
      if (closing) return;
      closing = true;
      app.log.info({ signal }, "shutting down");
      try {
        await app.close();
        await onClose();
        process.exit(0);
      } catch (error) {
        app.log.error({ err: error }, "error during shutdown");
        process.exit(1);
      }
    });
  }
}
