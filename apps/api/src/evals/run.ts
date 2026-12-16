import type { Check, Scenario } from "./scenarios";
import type { World } from "./world";

/**
 * Runs the §82 scenarios in one world and reports them (ZION-115). The report separates what Zion
 * enforces (system checks, target 100%) from how the model did (model checks plus a reviewer's
 * verdict, target 90% acceptable). Neither is a guarantee of real-world accuracy.
 */

export interface ScenarioReport {
  id: string;
  title: string;
  covers: string;
  skipped?: string;
  error?: string;
  checks: Check[];
  output?: unknown;
  modelCalls: number;
}

export interface EvalReport {
  mode: string;
  startedAt: string;
  durationMs: number;
  scenarios: ScenarioReport[];
  system: { passed: number; total: number };
  model: { passed: number; total: number };
}

export async function runScenarios(world: World, scenarios: Scenario[]): Promise<EvalReport> {
  const started = Date.now();
  const reports: ScenarioReport[] = [];
  for (const scenario of scenarios) {
    const base = { id: scenario.id, title: scenario.title, covers: scenario.covers };
    if (scenario.scriptedOnly && world.mode.kind !== "scripted") {
      reports.push({ ...base, skipped: "needs a scripted model", checks: [], modelCalls: 0 });
      continue;
    }
    const model = world.useModel(scenario.script);
    try {
      const result = await scenario.run(world, model);
      // A scripted model plays a part, so its answers are not graded.
      const checks =
        world.mode.kind === "scripted"
          ? result.checks.filter((c) => c.kind === "system")
          : result.checks;
      reports.push({ ...base, checks, output: result.output, modelCalls: model.requests.length });
    } catch (error) {
      reports.push({
        ...base,
        error: error instanceof Error ? error.message : String(error),
        checks: [],
        modelCalls: model.requests.length,
      });
    }
  }
  const tally = (kind: Check["kind"]) => {
    const all = reports.flatMap((r) => r.checks.filter((c) => c.kind === kind));
    return { passed: all.filter((c) => c.pass).length, total: all.length };
  };
  return {
    mode:
      world.mode.kind === "scripted"
        ? "scripted model"
        : `${world.mode.provider} ${world.mode.model}`,
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    scenarios: reports,
    system: tally("system"),
    model: tally("model"),
  };
}

const pct = (t: { passed: number; total: number }) =>
  t.total === 0 ? "n/a" : `${t.passed}/${t.total} (${Math.round((100 * t.passed) / t.total)}%)`;

/** A Markdown report with a review sheet: a person marks each live scenario acceptable or not. */
export function renderMarkdown(report: EvalReport): string {
  const lines = [
    `# Zion AI evaluation: ${report.mode}`,
    "",
    `Run ${report.startedAt}, ${(report.durationMs / 1000).toFixed(1)} s. Synthetic data only (blueprint §82).`,
    "",
    `- System checks (target 100%): **${pct(report.system)}**`,
    `- Model checks (target 90%, live models only): **${pct(report.model)}**`,
    "",
    "| Scenario | Covers | System | Model | Model calls |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const s of report.scenarios) {
    const count = (kind: Check["kind"]) => {
      const c = s.checks.filter((x) => x.kind === kind);
      return c.length ? `${c.filter((x) => x.pass).length}/${c.length}` : "—";
    };
    const status = s.skipped ? `skipped: ${s.skipped}` : s.error ? "**error**" : count("system");
    lines.push(`| ${s.title} | ${s.covers} | ${status} | ${count("model")} | ${s.modelCalls} |`);
  }
  for (const s of report.scenarios.filter((x) => !x.skipped)) {
    lines.push("", `## ${s.title}`, "", `Covers: ${s.covers}.`, "");
    if (s.error) lines.push(`**Error:** ${s.error}`, "");
    for (const c of s.checks)
      lines.push(
        `- ${c.pass ? "✅" : "❌"} [${c.kind}] ${c.name}${c.detail ? ` — ${c.detail}` : ""}`,
      );
    if (report.mode !== "scripted model") {
      lines.push(
        "",
        "Review: ☐ acceptable ☐ not acceptable. Notes:",
        "",
        "<details><summary>Output</summary>",
        "",
        "```json",
        JSON.stringify(s.output ?? null, null, 2).slice(0, 12_000),
        "```",
        "",
        "</details>",
      );
    }
  }
  return `${lines.join("\n")}\n`;
}
