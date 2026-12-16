/**
 * Background jobs of the support engine and the queue each runs on. AI work (classification,
 * investigations) shares "ticket-investigation"; outward calls (replies, pull requests) run on
 * "integration-sync". Jobs carry ids only: every handler claims its row by status, so a duplicate
 * or replayed job does nothing.
 */
export type SupportJob =
  | { name: "investigation.run"; id: string }
  | { name: "ticket.classify"; id: string; actorId: string }
  | { name: "draft.deliver"; id: string }
  | { name: "proposal.open_pr"; id: string };

export type SupportQueue = "ticket-investigation" | "integration-sync";

export const SUPPORT_JOB_QUEUE: Record<SupportJob["name"], SupportQueue> = {
  "investigation.run": "ticket-investigation",
  "ticket.classify": "ticket-investigation",
  "draft.deliver": "integration-sync",
  "proposal.open_pr": "integration-sync",
};

/** Retries: investigations retry provider outages; outward calls never retry on their own. */
export const SUPPORT_JOB_ATTEMPTS: Record<SupportJob["name"], number> = {
  "investigation.run": 3,
  "ticket.classify": 2,
  "draft.deliver": 1,
  "proposal.open_pr": 1,
};
