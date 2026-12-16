import { describe, expect, it } from "vitest";
import { buildApi } from "./app";
import { loadApiEnv } from "./env";

describe("api", () => {
  it("boots without optional dependencies and serves v1 + health", async () => {
    const app = await buildApi(loadApiEnv({}), { logging: false });
    const root = await app.inject({ url: "/api/v1" });
    expect(root.json().data).toMatchObject({ name: "zion-api", apiVersion: "v1" });
    const ready = await app.inject({ url: "/health/ready" });
    expect(ready.statusCode).toBe(200);
    expect(ready.json().data.checks).toEqual({
      database: { status: "not_configured" },
      redis: { status: "not_configured" },
    });
    await app.close();
  });

  it("limits routes without a session by client address", async () => {
    const app = await buildApi(loadApiEnv({ API_PUBLIC_RATE_LIMIT_PER_MINUTE: "2" }), {
      logging: false,
    });
    const hit = () => app.inject({ url: "/api/v1/platform/status" });
    expect((await hit()).statusCode).not.toBe(429);
    expect((await hit()).statusCode).not.toBe(429);
    const third = await hit();
    expect(third.statusCode).toBe(429);
    expect(Number(third.headers["retry-after"])).toBeGreaterThan(0);
    // Health checks are not limited.
    expect((await app.inject({ url: "/health" })).statusCode).toBe(200);
    await app.close();
  });
});
