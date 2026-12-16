/** Worker jobs for Phase 7 (ids only; handlers resolve everything else at run time). */
export type OperationsJob =
  | { name: "data.export"; id: string }
  | { name: "maintenance.tick" }
  | { name: "reports.tick" }
  | { name: "billing.tick" };

export const OPERATIONS_JOB_QUEUE = {
  "data.export": "maintenance",
  "maintenance.tick": "maintenance",
  "reports.tick": "scheduled-reports",
  "billing.tick": "billing-events",
} as const satisfies Record<OperationsJob["name"], string>;
