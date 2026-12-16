import { checkRepositoryPath, IntegrationError } from "@zion/integrations";
import { z } from "zod";

/**
 * Structured outputs (blueprint §35, D-045). The model submits these through a tool; the
 * arguments are validated here before anything is stored.
 */

export const TICKET_CATEGORIES = [
  "bug",
  "incident",
  "question",
  "configuration",
  "integration",
  "performance",
  "security",
  "data",
  "feature_request",
  "other",
] as const;
export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;

const text = (max: number) => z.string().trim().min(1).max(max);
const evidenceId = z.string().regex(/^E\d{1,3}$/, "Evidence IDs look like E1, E2…");

export const investigationResultSchema = z.object({
  summary: text(4000).describe("What happened and the most likely cause, in plain words."),
  findings: z
    .array(
      z.object({
        description: text(4000),
        evidenceIds: z
          .array(evidenceId)
          .max(20)
          .describe("The evidence that supports this finding."),
        status: z
          .enum(["confirmed", "suspected", "unknown"])
          .describe(
            "confirmed only when the cited evidence shows it directly; otherwise suspected.",
          ),
      }),
    )
    .max(20),
  possibleRootCauses: z.array(text(1000)).max(10),
  affectedComponents: z.array(text(200)).max(20),
  recommendedActions: z
    .array(
      z.object({
        title: text(200),
        description: z.string().max(2000),
        riskLevel: z.enum(["low", "medium", "high", "critical"]),
        approvalRequired: z.boolean(),
      }),
    )
    .max(10),
  proposedCodeChanges: z
    .array(
      z.object({
        filePath: z
          .string()
          .trim()
          .max(500)
          .optional()
          .describe("Path in the project's repository."),
        originalCode: z
          .string()
          .max(50_000)
          .optional()
          .describe(
            "The exact code being replaced, copied from the evidence. Empty for a new file.",
          ),
        proposedCode: text(50_000),
        explanation: z.string().max(4000),
      }),
    )
    .max(5),
  testCases: z.array(text(2000)).max(20),
  missingInformation: z.array(text(1000)).max(20),
  conflicts: z
    .array(
      z.object({
        description: text(1000).describe("What the evidence disagrees about."),
        evidenceIds: z
          .array(evidenceId)
          .min(2)
          .max(10)
          .describe("The evidence on each side of the disagreement."),
      }),
    )
    .max(10)
    .default([])
    .describe("Evidence that contradicts other evidence, flagged rather than resolved silently."),
  customerResponseDraft: z
    .string()
    .max(20_000)
    .optional()
    .describe(
      "A reply to the customer for a person to review. No promises of dates or fixes not yet made.",
    ),
});
export type InvestigationResult = z.infer<typeof investigationResultSchema>;

export const classificationSchema = z.object({
  category: z.enum(TICKET_CATEGORIES),
  priority: z.enum(PRIORITIES).describe("Urgency from the customer's impact, not their tone."),
  summary: text(600),
  affectedSystems: z.array(text(200)).max(10),
  missingInformation: z.array(text(500)).max(10),
});
export type Classification = z.infer<typeof classificationSchema>;

/** JSON Schema for a tool's input (no `$schema` key, which some providers reject). */
export function toolSchema(schema: z.ZodType): Record<string, unknown> {
  const json = { ...(z.toJSONSchema(schema) as Record<string, unknown>) };
  delete json.$schema;
  return json;
}

/** Zod plus the rules Zod cannot express: evidence must exist; confirmed needs evidence. */
export function validateInvestigation(
  input: unknown,
  evidenceLabels: ReadonlySet<string>,
): { ok: true; value: InvestigationResult } | { ok: false; problems: string[] } {
  const parsed = investigationResultSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues
        .slice(0, 10)
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    };
  }
  const problems: string[] = [];
  parsed.data.findings.forEach((f, i) => {
    for (const id of f.evidenceIds) {
      if (!evidenceLabels.has(id)) problems.push(`findings.${i}: evidence ${id} does not exist.`);
    }
    if (f.status === "confirmed" && f.evidenceIds.length === 0) {
      problems.push(
        `findings.${i}: a confirmed finding must cite evidence; otherwise mark it suspected.`,
      );
    }
  });
  parsed.data.conflicts.forEach((c, i) => {
    for (const id of c.evidenceIds) {
      if (!evidenceLabels.has(id)) problems.push(`conflicts.${i}: evidence ${id} does not exist.`);
    }
  });
  parsed.data.proposedCodeChanges.forEach((c, i) => {
    if (!c.filePath) return;
    try {
      checkRepositoryPath(c.filePath);
    } catch (error) {
      if (error instanceof IntegrationError)
        problems.push(`proposedCodeChanges.${i}: ${error.message}`);
      else throw error;
    }
  });
  return problems.length > 0 ? { ok: false, problems } : { ok: true, value: parsed.data };
}
