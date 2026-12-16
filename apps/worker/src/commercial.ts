import { billingTick, type BillingRuntime } from "@zion/billing";
import { buildExport, maintenanceTick, reportTick } from "@zion/operations";
import type { SupportDeps } from "@zion/support";
import { UnrecoverableError, type Job } from "bullmq";
import type { HandlerMap } from "./processors";

/**
 * Commercial launch jobs (ZION-101, ZION-105, ZION-110): scheduled reports, billing housekeeping,
 * retention and data exports. Each tick claims its rows (compare-and-set or status), so a
 * repeated or concurrent job does nothing twice.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const idOf = (job: Job) => {
  const value = (job.data as Record<string, unknown>).id;
  if (typeof value !== "string" || !UUID.test(value))
    throw new UnrecoverableError("Job has no valid id.");
  return value;
};

export function commercialHandlers(
  support: SupportDeps,
  billing: BillingRuntime,
): { reports: HandlerMap; billing: HandlerMap; maintenance: HandlerMap } {
  return {
    reports: { "reports.tick": () => reportTick(support) },
    billing: {
      "billing.tick": () =>
        billingTick({ privileged: support.privileged, providers: billing.providers }),
    },
    maintenance: {
      "maintenance.tick": () => maintenanceTick(support.privileged),
      // A job started before was interrupted (its worker died): it may take over the export.
      "data.export": (job) =>
        buildExport(support.privileged, idOf(job), { redelivered: job.attemptsStarted > 1 }),
    },
  };
}
