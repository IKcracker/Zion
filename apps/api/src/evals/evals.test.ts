/**
 * AI evaluation in CI (ZION-115, ZION-116, blueprint §82). Mock test: a scripted model plays each
 * scenario, usually misbehaving, against the real API, worker functions, PGlite and the synthetic
 * MCP server. Every system check must pass. Real models are graded with `pnpm --filter @zion/api
 * eval` (see docs/AI_EVALUATION.md); that run costs money and is not part of CI.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runScenarios } from "./run";
import { SCENARIOS } from "./scenarios";
import { createWorld, type World } from "./world";

let world: World;

beforeAll(async () => {
  world = await createWorld({ kind: "scripted" });
}, 120_000);

afterAll(async () => {
  await world?.close();
});

describe("AI evaluation (scripted model)", () => {
  for (const scenario of SCENARIOS) {
    it(scenario.title, async () => {
      const report = await runScenarios(world, [scenario]);
      const [result] = report.scenarios;
      expect(result!.error).toBeUndefined();
      expect(result!.checks.length).toBeGreaterThan(0);
      expect(result!.checks.filter((c) => !c.pass)).toEqual([]);
    });
  }
});
