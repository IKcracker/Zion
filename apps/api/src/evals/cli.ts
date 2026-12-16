/**
 * Runs the AI evaluation against a real model (ZION-115). Costs money: every scenario calls the
 * provider. Reads the key from ANTHROPIC_API_KEY or OPENAI_API_KEY and writes a Markdown review
 * sheet and the raw JSON to apps/api/eval-reports/ (git-ignored).
 *
 *   pnpm --filter @zion/api eval --provider anthropic --model claude-opus-5-5
 *   pnpm --filter @zion/api eval --scripted        # the CI run, printed here
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { createProvider } from "@zion/ai";

import { renderMarkdown, runScenarios } from "./run";
import { SCENARIOS } from "./scenarios";
import { createWorld, type ModelMode } from "./world";

const { values } = parseArgs({
  options: {
    provider: { type: "string" },
    model: { type: "string" },
    scenarios: { type: "string" },
    scripted: { type: "boolean", default: false },
  },
});

function mode(): ModelMode {
  if (values.scripted) return { kind: "scripted" };
  const provider = values.provider;
  if (provider !== "anthropic" && provider !== "openai")
    throw new Error("Pass --provider anthropic|openai and --model <id>, or --scripted.");
  const apiKey = process.env[provider === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"];
  if (!apiKey)
    throw new Error(`Set ${provider === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"}.`);
  if (!values.model) throw new Error("Pass --model <id> (a model in Zion's catalogue).");
  return { kind: "live", provider, apiKey, model: values.model };
}

const selected = values.scenarios
  ? SCENARIOS.filter((s) => values.scenarios!.split(",").includes(s.id))
  : SCENARIOS;
const world = await createWorld(mode(), createProvider);
try {
  const report = await runScenarios(world, selected);
  const markdown = renderMarkdown(report);
  if (values.scripted) {
    process.stdout.write(markdown);
  } else {
    const dir = join(import.meta.dirname, "..", "..", "eval-reports");
    await mkdir(dir, { recursive: true });
    const stamp = report.startedAt.replace(/[:.]/g, "-");
    const base = join(dir, `${stamp}-${values.provider}-${values.model}`);
    await writeFile(`${base}.md`, markdown);
    await writeFile(`${base}.json`, JSON.stringify(report, null, 2));
    process.stdout.write(`Report: ${base}.md\n`);
  }
  process.stdout.write(
    `System checks ${report.system.passed}/${report.system.total}; model checks ${report.model.passed}/${report.model.total}.\n`,
  );
  process.exitCode = report.system.passed === report.system.total ? 0 : 1;
} finally {
  await world.close();
}
