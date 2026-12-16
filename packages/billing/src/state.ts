import { PAYMENT_GRACE_DAYS } from "./plans";
import type { BillingEvent } from "./provider";

/** The subscription fields a billing event can change. */
export interface SubscriptionState {
  planKey: string;
  status: "trialing" | "active" | "past_due" | "canceled";
  provider: string;
  externalCustomerId: string | null;
  externalSubscriptionId: string | null;
  externalToken: string | null;
  currentPeriodEnd: Date | null;
  graceEndsAt: Date | null;
  cancelAtPeriodEnd: boolean;
  providerUpdatedAt: Date | null;
}

export type Transition =
  | { outcome: "applied"; next: SubscriptionState; detail: string }
  | { outcome: "ignored" | "stale"; detail: string };

const DAY = 24 * 3600_000;

/**
 * Pure state transition for one verified event (D-060). Events older than the newest one applied
 * are stale; a checkout's plan comes from our checkout record (`checkoutPlan`), a subscription's
 * from the provider plan code, never from free-form metadata.
 */
export function transition(
  current: SubscriptionState,
  event: BillingEvent,
  context: { checkoutPlan?: string | null; planFromCode?: string | null; now?: Date },
): Transition {
  const now = context.now ?? new Date();
  if (event.type === "ignored")
    return { outcome: "ignored", detail: `Not used: ${event.rawType}.` };
  if (
    current.providerUpdatedAt &&
    current.provider === event.provider &&
    event.occurredAt.getTime() < current.providerUpdatedAt.getTime()
  ) {
    return { outcome: "stale", detail: "Older than the last event applied." };
  }
  const base: SubscriptionState = {
    ...current,
    provider: event.provider,
    externalCustomerId: event.customerId ?? current.externalCustomerId,
    externalSubscriptionId: event.subscriptionId ?? current.externalSubscriptionId,
    externalToken: event.token ?? current.externalToken,
    providerUpdatedAt: event.occurredAt,
  };
  const later = (a: Date | null, b: Date | null) =>
    a && b ? (a.getTime() > b.getTime() ? a : b) : (a ?? b);

  switch (event.type) {
    case "checkout.completed": {
      if (!context.checkoutPlan) return { outcome: "ignored", detail: "No matching checkout." };
      return {
        outcome: "applied",
        detail: `Plan ${context.checkoutPlan} paid.`,
        next: {
          ...base,
          planKey: context.checkoutPlan,
          status: "active",
          currentPeriodEnd: event.periodEnd ?? new Date(now.getTime() + 31 * DAY),
          graceEndsAt: null,
          cancelAtPeriodEnd: false,
        },
      };
    }
    case "subscription.updated": {
      const planKey = context.planFromCode ?? current.planKey;
      const status = event.status ?? "active";
      const next: SubscriptionState = {
        ...base,
        planKey,
        currentPeriodEnd: event.periodEnd ?? current.currentPeriodEnd,
      };
      if (status === "active" || status === "non_renewing") {
        Object.assign(next, {
          status: "active",
          graceEndsAt: null,
          cancelAtPeriodEnd: status === "non_renewing",
        });
      } else if (status === "past_due") {
        Object.assign(next, {
          status: "past_due",
          graceEndsAt: current.graceEndsAt ?? new Date(now.getTime() + PAYMENT_GRACE_DAYS * DAY),
        });
      } else {
        Object.assign(next, endOrSchedule(next, now));
      }
      return { outcome: "applied", detail: `Subscription ${status.replace("_", "-")}.`, next };
    }
    case "payment.succeeded":
      return {
        outcome: "applied",
        detail: "Renewal paid.",
        next: {
          ...base,
          status: "active",
          graceEndsAt: null,
          currentPeriodEnd: later(event.periodEnd ?? null, current.currentPeriodEnd),
        },
      };
    case "payment.failed":
      return {
        outcome: "applied",
        detail: `Payment failed; ${PAYMENT_GRACE_DAYS} days' grace.`,
        next: {
          ...base,
          status: "past_due",
          graceEndsAt: current.graceEndsAt ?? new Date(now.getTime() + PAYMENT_GRACE_DAYS * DAY),
        },
      };
    case "subscription.canceled":
      return {
        outcome: "applied",
        detail: "Subscription cancelled.",
        next: { ...base, ...endOrSchedule(base, now) },
      };
  }
}

/** A cancellation keeps a paid period until it ends; without one it ends now. */
function endOrSchedule(state: SubscriptionState, now: Date): Partial<SubscriptionState> {
  if (state.status === "active" && state.currentPeriodEnd && state.currentPeriodEnd > now) {
    return { cancelAtPeriodEnd: true };
  }
  return { status: "canceled", cancelAtPeriodEnd: false, graceEndsAt: null };
}
