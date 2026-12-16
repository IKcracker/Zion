import { eventMatches, nextRunAt, renderTemplate, triggerSchema } from "@zion/agents";
import { describe, expect, it } from "vitest";
import {
  evaluateCondition,
  resolveOperand,
  supportTriageExample,
  validateDefinition,
  type WorkflowDefinition,
} from "./index";

const AGENT = "00000000-0000-4000-8000-000000000001";

describe("workflow definitions (D-055)", () => {
  it("accepts the blueprint example and rejects unsafe graphs", () => {
    const example = supportTriageExample(AGENT);
    expect(validateDefinition(example).problems).toEqual([]);

    // A record change reachable without approval.
    const unguarded: WorkflowDefinition = {
      ...example,
      edges: [...example.edges, { from: "investigate", to: "update" }],
    };
    expect(validateDefinition(unguarded).problems.join(" ")).toContain("needs an approval step");

    // A loop, a condition edge without a branch, and a reference to a later step.
    const looped: WorkflowDefinition = {
      ...example,
      edges: [...example.edges, { from: "update", to: "investigate" }],
    };
    expect(validateDefinition(looped).problems.join(" ")).toContain("loop");
    const noBranch: WorkflowDefinition = {
      ...example,
      edges: example.edges.map((e) => (e.to === "ask_for_info" ? { from: e.from, to: e.to } : e)),
    };
    expect(validateDefinition(noBranch).problems.join(" ")).toContain("needs a branch");
    const forward = structuredClone(example);
    const investigate = forward.nodes.find((n) => n.id === "investigate")!;
    if (investigate.type === "agent") investigate.config.input = "{{steps.update.ticketId}}";
    expect(validateDefinition(forward).problems.join(" ")).toContain("does not run before it");

    // Structure errors come from Zod.
    expect(
      validateDefinition({ nodes: [{ id: "X", type: "nope" }], edges: [] }).definition,
    ).toBeNull();
  });

  it("evaluates conditions on typed values and text", () => {
    const ctx = {
      steps: { review: { outcome: "success", count: 3 } },
      trigger: { subject: "Login fails" },
    };
    expect(
      evaluateCondition(resolveOperand("{{steps.review.outcome}}", ctx), "equals", "SUCCESS"),
    ).toBe(true);
    expect(
      evaluateCondition(resolveOperand("{{steps.review.count}}", ctx), "greater_than", "2"),
    ).toBe(true);
    expect(
      evaluateCondition(resolveOperand("Re: {{trigger.subject}}", ctx), "contains", "login"),
    ).toBe(true);
    expect(evaluateCondition(resolveOperand("{{steps.missing}}", ctx), "is_empty", "")).toBe(true);
    expect(renderTemplate("#{{trigger.subject}} {{steps.review}}", ctx)).toBe(
      '#Login fails {"outcome":"success","count":3}',
    );
  });
});

describe("triggers (D-056)", () => {
  it("computes interval and time-zone schedules, skipping missed slots", () => {
    const from = new Date("2026-12-16T10:00:00Z"); // Wednesday
    expect(nextRunAt({ type: "interval", minutes: 30 }, from).toISOString()).toBe(
      "2026-12-16T10:30:00.000Z",
    );
    // 09:00 in Johannesburg (UTC+2) on Wednesdays: today's slot has passed → next week.
    expect(
      nextRunAt(
        { type: "weekly", time: "09:00", days: [3], timezone: "Africa/Johannesburg" },
        from,
      ).toISOString(),
    ).toBe("2026-12-23T07:00:00.000Z");
    // London on the morning daylight saving starts (Sunday 29 March 2026): 09:00 BST = 08:00 UTC.
    expect(
      nextRunAt(
        { type: "weekly", time: "09:00", days: [0], timezone: "Europe/London" },
        new Date("2026-03-28T12:00:00Z"),
      ).toISOString(),
    ).toBe("2026-03-29T08:00:00.000Z");
  });

  it("validates event filters and matches payloads", () => {
    expect(
      triggerSchema.safeParse({
        kind: "event",
        event: "ticket.created",
        filters: { priority: "high" },
      }).success,
    ).toBe(true);
    expect(
      triggerSchema.safeParse({ kind: "event", event: "ticket.created", filters: { secret: "x" } })
        .success,
    ).toBe(false);
    expect(eventMatches({ priority: "high,urgent" }, { priority: "urgent" })).toBe(true);
    expect(eventMatches({ priority: "high" }, { priority: "low" })).toBe(false);
  });
});
