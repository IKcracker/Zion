import { createHash } from "node:crypto";
import { z } from "zod";
import { triggerSchema } from "./triggers";

/** Execution limits (ZION-089, D-053). The database enforces the same upper bounds. */
export const limitsSchema = z.object({
  maxExecutionSeconds: z.number().int().min(10).max(1800),
  maxToolCalls: z.number().int().min(0).max(100),
  maxIterations: z.number().int().min(1).max(30),
  maxTokenBudget: z.number().int().min(1000).max(2_000_000),
  maxCostUsd: z.number().min(0.01).max(50),
  maxConcurrentRuns: z.number().int().min(1).max(10),
});
export type AgentLimits = z.infer<typeof limitsSchema>;

/** Blueprint §39 example limits: 20 calls, 5 minutes, $1 per run, two concurrent runs. */
export const DEFAULT_LIMITS: AgentLimits = {
  maxExecutionSeconds: 300,
  maxToolCalls: 20,
  maxIterations: 10,
  maxTokenBudget: 200_000,
  maxCostUsd: 1,
  maxConcurrentRuns: 2,
};

/** The immutable configuration a published version pins (D-052). */
export const agentConfigSchema = z.object({
  name: z.string().min(1).max(120),
  instructions: z.string().trim().min(1, "Write the agent's instructions first.").max(20_000),
  modelId: z.uuid().nullable(),
  environmentId: z.uuid().nullable(),
  toolIds: z.array(z.uuid()).max(32),
  collectionIds: z.array(z.uuid()).max(20),
  trigger: triggerSchema,
  limits: limitsSchema,
});
export type AgentConfig = z.infer<typeof agentConfigSchema>;

/** Stable JSON (sorted keys) for hashing configurations and definitions. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export const sha256 = (value: unknown) =>
  createHash("sha256").update(stableJson(value)).digest("hex");

/** What an agent run hands back: validated before it is stored or used by a workflow. */
export const AGENT_OUTCOMES = ["success", "needs_information", "blocked", "failed"] as const;
export const agentResultSchema = z.object({
  summary: z.string().trim().min(1).max(4000).describe("What you did and found, in plain words."),
  outcome: z
    .enum(AGENT_OUTCOMES)
    .describe(
      "success when the task is done; needs_information when you need more input; blocked when a permission or approval stopped you; failed otherwise.",
    ),
  details: z.string().max(8000).optional().describe("Longer explanation, evidence or a draft."),
  data: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("Structured values a workflow may use."),
});
export type AgentResult = z.infer<typeof agentResultSchema>;

/** Built-in tool names; MCP tool names are namespaced ("crm__get_record"), so they never clash. */
export const SUBMIT_TOOL = "submit_result";
export const KNOWLEDGE_TOOL = "search_knowledge";
