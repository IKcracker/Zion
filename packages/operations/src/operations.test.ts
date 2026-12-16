import { describe, expect, it } from "vitest";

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
