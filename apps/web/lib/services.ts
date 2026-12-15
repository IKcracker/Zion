import "server-only";

/**
 * Internal service endpoints. Server-only: these are never exposed to the browser.
 * Defaults match the local ports in .env.example.
 */
export const SERVICES = [
  { id: "api", name: "REST API", url: process.env.ZION_API_URL ?? "http://localhost:4000" },
  {
    id: "mcp-gateway",
    name: "MCP gateway",
    url: process.env.ZION_MCP_GATEWAY_URL ?? "http://localhost:4100",
  },
  {
    id: "worker",
    name: "Background worker",
    url: process.env.ZION_WORKER_URL ?? "http://localhost:4200",
  },
] as const;

export type ServiceId = (typeof SERVICES)[number]["id"];

export interface ServiceHealth {
  id: ServiceId;
  name: string;
  state: "ok" | "degraded" | "unreachable";
  version?: string;
  checks: Record<string, string>;
}

/** Reads each service's readiness endpoint. Runs at request time; never cached. */
export async function getServiceHealth(): Promise<ServiceHealth[]> {
  return Promise.all(
    SERVICES.map(async ({ id, name, url }): Promise<ServiceHealth> => {
      try {
        const response = await fetch(`${url}/health/ready`, {
          cache: "no-store",
          signal: AbortSignal.timeout(2500),
        });
        const body = (await response.json()) as {
          data?: { status: string; version: string; checks: Record<string, { status: string }> };
        };
        if (!body.data) return { id, name, state: "unreachable", checks: {} };
        return {
          id,
          name,
          state: body.data.status === "ok" ? "ok" : "degraded",
          version: body.data.version,
          checks: Object.fromEntries(
            Object.entries(body.data.checks).map(([key, check]) => [key, check.status]),
          ),
        };
      } catch {
        return { id, name, state: "unreachable", checks: {} };
      }
    }),
  );
}
