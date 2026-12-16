import { Alert } from "@zion/ui/components/states";
import { cn } from "@zion/ui/lib/utils";
import Link from "next/link";
import { ENTITLEMENT_LABEL, formatDate, LIMIT_KEYS } from "@/lib/format";
import type { Entitlement, OrganisationPlan } from "@/lib/types";

/** One plan limit against current usage (ZION-102). Unlimited limits show the count only. */
export function EntitlementMeter({ entitlement }: { entitlement: Entitlement }) {
  const used = entitlement.used ?? 0;
  const limit = entitlement.limit;
  const percent = limit === null ? 0 : limit === 0 ? 100 : Math.min(100, (used / limit) * 100);
  const name = ENTITLEMENT_LABEL[entitlement.key] ?? entitlement.key;
  return (
    <div className="grid gap-1.5">
      <div className="flex justify-between gap-2 text-sm">
        <span>{name}</span>
        <span className="tabular-nums text-muted-foreground">
          {limit === null ? `${used} · unlimited` : `${used} of ${limit}`}
        </span>
      </div>
      {limit !== null && (
        <div
          role="meter"
          aria-label={`${name} used`}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={used}
          className="h-2 overflow-hidden rounded-full bg-muted"
        >
          <div
            className={cn(
              "h-full rounded-full",
              percent >= 100 ? "bg-destructive" : percent >= 80 ? "bg-warning" : "bg-primary",
            )}
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
    </div>
  );
}

export const limitsOf = (entitlements: Entitlement[]) =>
  LIMIT_KEYS.map((key) => entitlements.find((e) => e.key === key)).filter((e): e is Entitlement =>
    Boolean(e),
  );
export const featuresOf = (entitlements: Entitlement[]) =>
  entitlements.filter((e) => !LIMIT_KEYS.includes(e.key));

const daysUntil = (iso: string) => Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);

/**
 * The one line every member should see when the plan needs attention: a trial about to end, a
 * failed payment, an inactive plan or a scheduled deletion (D-061, D-063). Null when all is well.
 */
export function PlanNotice({ plan, base }: { plan: OrganisationPlan; base: string }) {
  const owner = plan.role === "owner";
  const billing = owner ? (
    <Link className="font-medium underline" href={`${base}/settings/billing`}>
      Open billing
    </Link>
  ) : (
    <span>Ask an owner to choose a plan.</span>
  );
  if (plan.deletionScheduledFor) {
    return (
      <Alert>
        This organisation is scheduled for deletion on {formatDate(plan.deletionScheduledFor)}.{" "}
        {owner ? (
          <Link className="font-medium underline" href={`${base}/settings/data`}>
            Cancel deletion
          </Link>
        ) : (
          "An owner can cancel it."
        )}
      </Alert>
    );
  }
  if (!plan.active) {
    return (
      <Alert>
        The subscription is not active. You can read and export everything, but new work and AI runs
        are paused. {billing}
      </Alert>
    );
  }
  if (plan.status === "past_due") {
    return (
      <Alert>
        The last payment failed. The plan keeps working until {formatDate(plan.graceEndsAt)}.{" "}
        {billing}
      </Alert>
    );
  }
  if (plan.status === "trialing" && plan.trialEndsAt && daysUntil(plan.trialEndsAt) <= 7) {
    const days = daysUntil(plan.trialEndsAt);
    return (
      <Alert tone="info">
        The {plan.planName} trial ends {days <= 1 ? "within a day" : `in ${days} days`} (
        {formatDate(plan.trialEndsAt)}). {billing}
      </Alert>
    );
  }
  return null;
}
