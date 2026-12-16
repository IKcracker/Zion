import type { Classification, InvestigationResult } from "./schemas";

/**
 * Deterministic text built without a model: the simulated provider's submissions (development and
 * tests only) and resolution articles (D-048).
 */

export interface EvidenceSummary {
  label: string;
  kind: string;
  title: string;
  content: string;
}

/** What the simulated model submits: grounded in the evidence it was given, so tests can check citations. */
export function simulatedInvestigation(input: {
  title: string;
  evidence: EvidenceSummary[];
  hasTicket: boolean;
}): InvestigationResult {
  const byKind = (kind: string) => input.evidence.filter((e) => e.kind === kind);
  const knowledge = byKind("knowledge");
  const tools = byKind("tool_result");
  const code =
    input.evidence.find((e) => e.kind === "repository") ??
    byKind("input").find((e) => /code/i.test(e.title));
  const first = input.evidence[0];
  const findings: InvestigationResult["findings"] = [];
  if (knowledge[0]) {
    findings.push({
      description: `The project documentation describes the expected behaviour (${knowledge[0].title}).`,
      evidenceIds: [knowledge[0].label],
      status: "confirmed",
    });
  }
  if (tools[0]) {
    findings.push({
      description: `The live record was read: ${tools[0].content.replace(/\s+/g, " ").slice(0, 160)}`,
      evidenceIds: [tools[0].label],
      status: "confirmed",
    });
  }
  findings.push({
    description: `The reported problem ("${input.title.slice(0, 120)}") is likely caused by missing input validation.`,
    evidenceIds: first ? [first.label] : [],
    status: "suspected",
  });
  const line = code?.content
    .split("\n")
    .find((l) => l.trim().length > 0)
    ?.trim();
  return {
    summary: `Simulated investigation of "${input.title.slice(0, 200)}" using ${input.evidence.length} pieces of evidence.`,
    findings,
    possibleRootCauses: ["A required value is missing before the record is created."],
    affectedComponents: ["Record creation"],
    recommendedActions: [
      {
        title: "Validate the identifier before creating the record",
        description: "Reject the request with a clear message when the identifier is missing.",
        riskLevel: "medium",
        approvalRequired: true,
      },
    ],
    proposedCodeChanges:
      code && line
        ? [
            {
              filePath: code.kind === "repository" ? code.title : undefined,
              originalCode: line,
              proposedCode: `// Zion: validate input before use\n${line}`,
              explanation: "Adds a validation step before the existing line.",
            },
          ]
        : [],
    testCases: ["Create a record without the identifier and expect a validation error."],
    missingInformation: tools.length === 0 ? ["The failing record's ID."] : [],
    conflicts: [],
    customerResponseDraft: input.hasTicket
      ? "Thank you for reporting this. Our investigation points to a missing value in the record creation step. We are reviewing a correction and will test it before releasing it."
      : undefined,
  };
}

export function simulatedClassification(subject: string, description: string): Classification {
  const text = `${subject} ${description}`.toLowerCase();
  const urgent = /(down|outage|cannot|can't|fails?|failing|error|urgent)/.test(text);
  return {
    category: /(slow|timeout|performance)/.test(text) ? "performance" : urgent ? "bug" : "question",
    priority: /(outage|down|urgent)/.test(text) ? "urgent" : urgent ? "high" : "medium",
    summary: `Simulated classification: ${subject.slice(0, 200)}`,
    affectedSystems: [],
    missingInformation: description.length < 40 ? ["Steps to reproduce"] : [],
  };
}

/** A resolution article for people to edit and publish into project knowledge. */
export function composeResolutionArticle(input: {
  ticketNumber: number;
  subject: string;
  description: string;
  result: InvestigationResult | null;
  reply: string | null;
}): { title: string; body: string } {
  const r = input.result;
  const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n");
  const sections = [
    `# ${input.subject}`,
    `Resolved support ticket #${input.ticketNumber}.`,
    `## Symptoms\n\n${input.description.trim().slice(0, 4000) || "(no description)"}`,
  ];
  if (r) {
    sections.push(`## Cause\n\n${r.summary}`);
    const confirmed = r.findings.filter((f) => f.status === "confirmed").map((f) => f.description);
    if (confirmed.length) sections.push(`## Confirmed findings\n\n${list(confirmed)}`);
    if (r.possibleRootCauses.length)
      sections.push(`## Root cause\n\n${list(r.possibleRootCauses)}`);
    if (r.recommendedActions.length) {
      sections.push(
        `## Resolution\n\n${list(r.recommendedActions.map((a) => `${a.title}: ${a.description}`))}`,
      );
    }
    if (r.testCases.length) sections.push(`## How to verify\n\n${list(r.testCases)}`);
    if (r.affectedComponents.length)
      sections.push(`## Affected components\n\n${list(r.affectedComponents)}`);
  }
  if (input.reply) sections.push(`## What we told the customer\n\n${input.reply.trim()}`);
  return { title: `Resolution: ${input.subject}`.slice(0, 200), body: sections.join("\n\n") };
}
