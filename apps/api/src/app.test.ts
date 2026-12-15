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
});
