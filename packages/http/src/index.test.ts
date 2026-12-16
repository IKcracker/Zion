import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { createRateLimiter, createServer, HttpError } from "./index";

describe("createServer", () => {
  let app: Awaited<ReturnType<typeof createServer>>;

  beforeAll(async () => {
    app = await createServer({
      service: "test",
      version: "0.0.0",
      logging: false,
      healthChecks: {
        good: async () => {},
        missing: null,
        bad: async () => {
          throw new Error("connect ECONNREFUSED postgres://user:pw@db:5432/x");
        },
      },
    });
    app.get("/boom/http", async () => {
      throw new HttpError(409, "CONFLICT", "Already exists.");
    });
    app.get("/boom/zod", async () => z.object({ name: z.string() }).parse({}));
    app.get("/boom/crash", async () => {
      throw new Error("db password leaked here");
    });
    await app.ready();
  });
  afterAll(() => app.close());

  it("serves liveness with correlation id echoed", async () => {
    const res = await app.inject({ url: "/health", headers: { "x-request-id": "req_abc" } });
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-request-id"]).toBe("req_abc");
    expect(res.json()).toMatchObject({ data: { status: "ok" }, meta: { requestId: "req_abc" } });
  });

  it("reports degraded readiness without leaking connection strings", async () => {
    const res = await app.inject({ url: "/health/ready" });
    expect(res.statusCode).toBe(503);
    const { checks } = res.json().data;
    expect(checks.good.status).toBe("ok");
    expect(checks.missing.status).toBe("not_configured");
    expect(checks.bad.status).toBe("error");
    expect(res.body).not.toContain("user:pw");
  });

  it("maps errors to standard envelopes", async () => {
    expect((await app.inject({ url: "/nope" })).json().error.code).toBe("NOT_FOUND");
    expect((await app.inject({ url: "/boom/http" })).json().error).toMatchObject({
      code: "CONFLICT",
    });
    const zod = await app.inject({ url: "/boom/zod" });
    expect(zod.statusCode).toBe(400);
    expect(zod.json().error.code).toBe("VALIDATION_FAILED");
    const crash = await app.inject({ url: "/boom/crash" });
    expect(crash.statusCode).toBe(500);
    expect(crash.body).not.toContain("password");
  });
});

describe("createRateLimiter", () => {
  it("allows the limit per key per window, then reports when to retry", () => {
    let time = 120_000;
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => time });
    expect(limiter.hit("a").allowed).toBe(true);
    expect(limiter.hit("a").allowed).toBe(true);
    time += 15_000;
    expect(limiter.hit("a")).toMatchObject({ allowed: false, retryAfterSeconds: 45 });
    expect(limiter.hit("b").allowed).toBe(true);
    time += 45_000;
    expect(limiter.hit("a")).toMatchObject({ allowed: true, remaining: 1 });
  });
});
