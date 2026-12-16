/**
 * Automation jobs (blueprint §69): agent runs on "ai-execution", workflow processing and the
 * 15-second tick on "workflow-execution". Jobs carry ids only; every handler claims its row by
 * status or lease, so a duplicate job does nothing.
 */
export type AutomationJob =
  { name: "agent.run"; id: string } | { name: "workflow.advance"; id: string };

export type AutomationQueue = "ai-execution" | "workflow-execution";

export const AUTOMATION_JOB_QUEUE: Record<AutomationJob["name"], AutomationQueue> = {
  "agent.run": "ai-execution",
  "workflow.advance": "workflow-execution",
};

/** Agent runs retry provider outages (the run resumes from its checkpoint). */
export const AUTOMATION_JOB_ATTEMPTS: Record<AutomationJob["name"], number> = {
  "agent.run": 3,
  "workflow.advance": 3,
};
