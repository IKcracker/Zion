import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createRateLimiter,
  createServer,
  createSharedRateLimiter,
  HttpError,
  type CounterStore,
} from "./index";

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

describe("createSharedRateLimiter", () => {
  const memoryStore = (ready = true): CounterStore & { counts: Map<string, number> } => {
    const counts = new Map<string, number>();
    return {
      counts,
      ready: () => ready,
      async increment(key) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
        return counts.get(key)!;
      },
    };
  };

  it("counts across instances that share a store", async () => {
    const store = memoryStore();
    const time = 90_000;
    const a = createSharedRateLimiter({ limit: 2, store, scope: "user", now: () => time });
    const b = createSharedRateLimiter({ limit: 2, store, scope: "user", now: () => time });
    expect((await a.hit("u1")).allowed).toBe(true);
    expect((await b.hit("u1")).allowed).toBe(true);
    expect(await a.hit("u1")).toMatchObject({ allowed: false, retryAfterSeconds: 30 });
    expect((await b.hit("u2")).allowed).toBe(true);
    // Scopes do not share counters.
    const ip = createSharedRateLimiter({ limit: 2, store, scope: "ip", now: () => time });
    expect((await ip.hit("u1")).allowed).toBe(true);
  });

  it("counts in memory when the store is away, failing or slow", async () => {
    const fallbacks: unknown[] = [];
    const away = createSharedRateLimiter({ limit: 1, store: memoryStore(false), scope: "user" });
    expect((await away.hit("u")).allowed).toBe(true);
    expect((await away.hit("u")).allowed).toBe(false);

    const failing = createSharedRateLimiter({
      limit: 1,
      scope: "user",
      store: { ready: () => true, increment: () => Promise.reject(new Error("READONLY")) },
      onFallback: (e) => fallbacks.push(e),
    });
    expect((await failing.hit("u")).allowed).toBe(true);
    expect((await failing.hit("u")).allowed).toBe(false);

    const slow = createSharedRateLimiter({
      limit: 1,
      scope: "user",
      timeoutMs: 10,
      store: { ready: () => true, increment: () => new Promise(() => {}) },
      onFallback: (e) => fallbacks.push(e),
    });
    expect((await slow.hit("u")).allowed).toBe(true);
    expect(fallbacks).toHaveLength(3);
  });
});

describe("metrics", () => {
  it("serves request counts by route pattern to the token holder only", async () => {
    const app = await createServer({
      service: "test",
      version: "0",
      logging: false,
      metrics: {
        token: "t".repeat(32),
        gauges: () => [{ name: "zion_x", help: "x", samples: [{ value: 3 }] }],
      },
    });
    app.get("/things/:id", async () => ({ ok: true }));
    await app.inject({ url: "/things/123" });
    await app.inject({ url: "/things/456" });
    expect((await app.inject({ url: "/metrics" })).statusCode).toBe(404);
    expect(
      (await app.inject({ url: "/metrics", headers: { authorization: "Bearer wrong" } }))
        .statusCode,
    ).toBe(404);
    const res = await app.inject({
      url: "/metrics",
      headers: { authorization: `Bearer ${"t".repeat(32)}` },
    });
    expect(res.statusCode).toBe(200);
    // One series for the pattern, not one per id.
    expect(res.body).toContain(
      'zion_http_requests_total{service="test",method="GET",route="/things/:id",status="200"} 2',
    );
    expect(res.body).not.toContain("123");
    expect(res.body).toContain('zion_x{service="test"} 3');
    await app.close();

    const without = await createServer({ service: "test", version: "0", logging: false });
    expect((await without.inject({ url: "/metrics" })).statusCode).toBe(404);
    await without.close();
  });
});
