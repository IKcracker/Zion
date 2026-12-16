import { describe, expect, it } from "vitest";
import { checkConfiguration } from "./preflight";

import { nextReportRun, unsupportedFigures, type ReportFacts } from "./reports";

const NOW = new Date("2027-01-10T12:00:00Z");

describe("reports", () => {
  const facts = {
    project: { name: "CRM", code: "CRM-01", client: "Acme", status: "live", health: "on_track" },
    period: { start: "2027-01-03T00:00:00.000Z", end: "2027-01-10T00:00:00.000Z", days: 7 },
    tickets: { received: 12, resolved: 9, open: 3, avgResolutionHours: 5.5 },
    investigations: { completed: 2, failed: 0 },
    agentRuns: { total: 48, completed: 45, failed: 3, successRate: 94 },
    workflowRuns: { total: 0, completed: 0, failed: 0 },
    approvals: { pending: 1 },
    ai: { costUsd: 12.8, calls: 30 },
    mcp: { connections: 2, unhealthy: 0, executions: 10, failedExecutions: 0 },
    knowledge: { documents: 4, added: 1 },
  } satisfies ReportFacts;

  it("flags figures the facts do not contain", () => {
    expect(unsupportedFigures("12 tickets, 9 resolved, $12.80 spent, 94% success.", facts)).toEqual(
      [],
    );
    expect(unsupportedFigures("78% of tasks done and 1,250 users affected.", facts)).toEqual([
      "78",
      "1,250",
    ]);
  });

  it("schedules deliveries at local time", () => {
    const weekly = nextReportRun(
      {
        frequency: "weekly",
        timeOfDay: "08:00",
        timezone: "Africa/Johannesburg",
        dayOfWeek: 1,
        dayOfMonth: null,
      },
      NOW,
    );
    expect(weekly.toISOString()).toBe("2027-01-11T06:00:00.000Z");
    const monthly = nextReportRun(
      {
        frequency: "monthly",
        timeOfDay: "09:30",
        timezone: "UTC",
        dayOfWeek: null,
        dayOfMonth: 5,
      },
      NOW,
    );
    expect(monthly.toISOString()).toBe("2027-02-05T09:30:00.000Z");
  });
});

describe("preflight configuration", () => {
  const key = Buffer.alloc(32, 7).toString("base64");
  const good = {
    NODE_ENV: "production",
    ZION_VAULT_KEYS: `k1:${key}`,
    ZION_MCP_TOKEN_SECRET: "q7Zr2mVx9LpT4cYb8NwE5hJs3KdF6gAu",
    METRICS_TOKEN: "m".repeat(8) + "Xy93kLp02QwErTy77Zx",
    DATABASE_URL: "postgresql://zion:pw@db.example.org:5432/postgres",
    REDIS_URL: "rediss://default:pw@redis.example.org:6380",
    SUPABASE_URL: "https://abc.supabase.co",
    NEXT_PUBLIC_SITE_URL: "https://app.zion.test",
    ZION_MCP_GATEWAY_URL: "https://mcp.zion.test",
    CORS_ORIGINS: "https://app.zion.test",
    TRUST_PROXY_HOPS: "1",
    BILLING_PROVIDER: "paystack",
    PAYSTACK_SECRET_KEY: "sk_live_abc",
    PAYSTACK_PLAN_CODES: "starter:PLN_a",
  };
  const failed = (env: Record<string, string | undefined>, target: "staging" | "production") =>
    checkConfiguration(env, target)
      .filter((f) => f.status === "fail")
      .map((f) => f.check);

  it("passes a complete production configuration", () => {
    expect(checkConfiguration(good, "production").filter((f) => f.status !== "pass")).toEqual([]);
  });

  it("refuses development settings, loose origins and the wrong payment key", () => {
    expect(
      failed(
        {
          ...good,
          NODE_ENV: "development",
          CORS_ORIGINS: "https://app.zion.test,http://localhost:3000",
          MCP_ALLOWED_PRIVATE_HOSTS: "localhost:4300",
          ZION_VAULT_KEYS: "k1:c2hvcnQ=",
          ZION_MCP_TOKEN_SECRET: "change-me-change-me-change-me-change-me",
          PAYSTACK_SECRET_KEY: "sk_test_abc",
        },
        "production",
      ),
    ).toEqual([
      "NODE_ENV",
      "ZION_VAULT_KEYS",
      "ZION_MCP_TOKEN_SECRET",
      "CORS_ORIGINS",
      "MCP_ALLOWED_PRIVATE_HOSTS",
      "PAYSTACK_SECRET_KEY",
    ]);
    // A live key on staging would charge real cards.
    expect(failed(good, "staging")).toEqual(["PAYSTACK_SECRET_KEY"]);
    // No finding ever repeats a value.
    const text = JSON.stringify(checkConfiguration(good, "production"));
    expect(text).not.toContain("sk_live_abc");
    expect(text).not.toContain(key);
  });
});
