import { notify } from "@zion/agents";
import type { PrivilegedDatabase, Queryable } from "@zion/database";

import {
  BillingError,
  type BillingEvent,
  type BillingProvider,
  type ProviderKind,
} from "./provider";
import { transition, type SubscriptionState } from "./state";

/**
 * Billing state changes (ZION-101, D-060). Every verified event is recorded once; it is applied
 * only to the organisation its checkout, subscription or customer id belongs to, in a transaction
 * that locks the subscription row. Network calls to the provider happen outside transactions.
 */
export interface BillingDeps {
  privileged: PrivilegedDatabase;
  providers: Partial<Record<ProviderKind, BillingProvider>>;
  now?: () => Date;
}

export type EventOutcome = "applied" | "ignored" | "stale" | "unmatched" | "duplicate";

const SUBSCRIPTION_SQL = `select plan_key as "planKey", status, provider, external_customer_id as "externalCustomerId",
  external_subscription_id as "externalSubscriptionId", external_token as "externalToken",
  current_period_end as "currentPeriodEnd", grace_ends_at as "graceEndsAt",
  cancel_at_period_end as "cancelAtPeriodEnd", provider_updated_at as "providerUpdatedAt"
  from public.subscriptions where organisation_id = $1`;

const toState = (row: Record<string, unknown>): SubscriptionState => {
  const date = (v: unknown) => (v ? new Date(v as string) : null);
  return {
    ...(row as unknown as SubscriptionState),
    currentPeriodEnd: date(row.currentPeriodEnd),
    graceEndsAt: date(row.graceEndsAt),
    providerUpdatedAt: date(row.providerUpdatedAt),
  };
};

export async function ownersOf(db: Queryable, organisationId: string) {
  const { rows } = await db.query<{ userId: string }>(
    `select user_id as "userId" from public.organisation_members
     where organisation_id = $1 and role = 'owner' and status = 'active'`,
    [organisationId],
  );
  return rows.map((r) => r.userId);
}

/** The organisation an event belongs to: our checkout, then the subscription, then an unambiguous customer. */
async function match(tx: Queryable, event: BillingEvent) {
  if (event.reference) {
    const { rows } = await tx.query<{ organisationId: string; planKey: string }>(
      `select organisation_id as "organisationId", plan_key as "planKey" from public.billing_checkouts
       where id = $1 and provider = $2`,
      [event.reference, event.provider],
    );
    if (rows[0]) return { organisationId: rows[0].organisationId, checkoutPlan: rows[0].planKey };
    return null;
  }
  if (event.subscriptionId) {
    const { rows } = await tx.query<{ organisationId: string }>(
      `select organisation_id as "organisationId" from public.subscriptions
       where provider = $1 and external_subscription_id = $2`,
      [event.provider, event.subscriptionId],
    );
    if (rows[0]) return { organisationId: rows[0].organisationId, checkoutPlan: null };
  }
  if (event.customerId) {
    // A provider customer is a person (their email), who may pay for several organisations. Only
    // an unambiguous customer identifies the organisation; otherwise the event stays unmatched
    // for an operator rather than changing the wrong subscription (W-4).
    const { rows } = await tx.query<{ organisationId: string }>(
      `select distinct organisation_id as "organisationId" from (
         select organisation_id from public.subscriptions
         where provider = $1 and external_customer_id = $2
         union all
         select organisation_id from public.billing_checkouts
         where provider = $1 and external_customer_id = $2) m`,
      [event.provider, event.customerId],
    );
    if (rows.length === 1) return { organisationId: rows[0]!.organisationId, checkoutPlan: null };
  }
  return null;
}

export async function processBillingEvent(
  deps: BillingDeps,
  event: BillingEvent,
): Promise<{ outcome: EventOutcome; organisationId?: string; detail?: string }> {
  const now = deps.now?.() ?? new Date();
  const seen = await deps.privileged.query(
    "select 1 from public.billing_events where provider = $1 and external_id = $2",
    [event.provider, event.id],
  );
  if (seen.rows.length > 0) return { outcome: "duplicate" };

  const provider = deps.providers[event.provider];
  let result: { outcome: EventOutcome; organisationId?: string; detail: string; notice?: string };
  try {
    result = await deps.privileged.transaction(async (tx) => {
      const owner = await match(tx, event);
      let outcome: EventOutcome = "unmatched";
      let detail = "No organisation matches this event.";
      let notice: string | undefined;
      if (owner) {
        const row = (
          await tx.query<Record<string, unknown>>(`${SUBSCRIPTION_SQL} for update`, [
            owner.organisationId,
          ])
        ).rows[0];
        if (!row) {
          detail = "The organisation has no subscription record.";
        } else {
          const current = toState(row);
          const step = transition(current, event, {
            checkoutPlan: owner.checkoutPlan,
            planFromCode: provider?.planKeyFor(event.planCode) ?? null,
            now,
          });
          outcome = step.outcome;
          detail = step.detail;
          if (step.outcome === "applied") {
            const n = step.next;
            await tx.query(
              `update public.subscriptions set plan_key = $2, status = $3, provider = $4,
                 external_customer_id = $5, external_subscription_id = $6, external_token = $7,
                 current_period_end = $8, grace_ends_at = $9, cancel_at_period_end = $10,
                 provider_updated_at = $11
               where organisation_id = $1`,
              [
                owner.organisationId,
                n.planKey,
                n.status,
                n.provider,
                n.externalCustomerId,
                n.externalSubscriptionId,
                n.externalToken,
                n.currentPeriodEnd,
                n.graceEndsAt,
                n.cancelAtPeriodEnd,
                n.providerUpdatedAt,
              ],
            );
            if (event.reference) {
              await tx.query(
                `update public.billing_checkouts set status = 'completed', completed_at = now()
                 where id = $1 and status <> 'completed'`,
                [event.reference],
              );
            }
            if (event.type === "checkout.completed") notice = `Your ${n.planKey} plan is active.`;
            if (n.status === "past_due" && current.status !== "past_due") {
              notice = "A payment failed. Paid features keep working during the grace period.";
            }
            if (n.status === "canceled" && current.status !== "canceled") {
              notice = "Your subscription has ended.";
            } else if (n.cancelAtPeriodEnd && !current.cancelAtPeriodEnd) {
              notice = "Your subscription will not renew.";
            }
          }
        }
      }
      await tx.query(
        `insert into public.billing_events (provider, external_id, event_type, organisation_id, occurred_at,
           outcome, detail, data)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          event.provider,
          event.id,
          event.rawType.slice(0, 80),
          owner?.organisationId ?? null,
          event.occurredAt,
          outcome,
          detail.slice(0, 500),
          JSON.stringify({
            type: event.type,
            reference: event.reference,
            subscriptionId: event.subscriptionId,
            planCode: event.planCode,
            status: event.status,
            periodEnd: event.periodEnd,
          }),
        ],
      );
      return { outcome, organisationId: owner?.organisationId, detail, notice };
    });
  } catch (error) {
    // Two deliveries of one event raced: the loser rolls back.
    if ((error as { code?: string }).code === "23505") return { outcome: "duplicate" };
    throw error;
  }
  if (result.notice && result.organisationId) {
    await notify(deps.privileged, {
      organisationId: result.organisationId,
      projectId: null,
      userIds: await ownersOf(deps.privileged, result.organisationId),
      kind: "billing.notice",
      title: result.notice,
      link: "settings/billing",
      dedupKey: `billing:${event.provider}:${event.id}`,
    });
  }
  return { outcome: result.outcome, organisationId: result.organisationId, detail: result.detail };
}

/** Fetches the provider's state and applies it as an event (after webhooks and on schedule). */
export async function refreshSubscription(deps: BillingDeps, organisationId: string) {
  const row = (
    await deps.privileged.query<Record<string, unknown>>(SUBSCRIPTION_SQL, [organisationId])
  ).rows[0];
  if (!row) return null;
  const state = toState(row);
  const provider = deps.providers[state.provider as ProviderKind];
  if (!provider || !state.externalSubscriptionId) return null;
  const remote = await provider.getSubscription(state.externalSubscriptionId);
  if (!remote) return null;
  const now = deps.now?.() ?? new Date();
  return processBillingEvent(deps, {
    provider: provider.kind,
    id: `sync:${remote.subscriptionId}:${remote.status}:${remote.periodEnd?.toISOString() ?? "-"}:${remote.planCode ?? "-"}`,
    type: "subscription.updated",
    rawType: "sync",
    occurredAt: now,
    subscriptionId: remote.subscriptionId,
    customerId: remote.customerId,
    planCode: remote.planCode,
    status: remote.status,
    periodEnd: remote.periodEnd,
    token: remote.token,
  });
}

/** Starts a checkout for an owner. The plan must be self-serve and differ from a paid current plan. */
export async function startCheckout(
  deps: BillingDeps,
  input: {
    provider: ProviderKind;
    organisationId: string;
    planKey: string;
    email: string;
    requestedBy: string;
    callbackUrl: string;
  },
) {
  const provider = deps.providers[input.provider];
  if (!provider) throw new BillingError("Online payment is not configured.", "configuration");
  const plan = (
    await deps.privileged.query<{ price: number | null; currency: string; selfServe: boolean }>(
      `select monthly_price_cents as price, currency, self_serve as "selfServe"
       from public.subscription_plans where key = $1 and active`,
      [input.planKey],
    )
  ).rows[0];
  if (!plan?.selfServe || plan.price === null) {
    throw new BillingError("This plan is arranged with our team, not through checkout.", "invalid");
  }
  const { rows } = await deps.privileged.query<{ id: string }>(
    `insert into public.billing_checkouts (organisation_id, plan_key, provider, requested_by)
     values ($1, $2, $3, $4) returning id`,
    [input.organisationId, input.planKey, input.provider, input.requestedBy],
  );
  const reference = rows[0]!.id;
  const checkout = await provider.createCheckout({
    reference,
    organisationId: input.organisationId,
    planKey: input.planKey,
    amountCents: plan.price,
    currency: plan.currency,
    email: input.email,
    callbackUrl: input.callbackUrl,
  });
  if (checkout.externalCustomerId) {
    await deps.privileged.query(
      "update public.billing_checkouts set external_customer_id = $2 where id = $1",
      [reference, checkout.externalCustomerId],
    );
  }
  return { reference, url: checkout.url };
}

/** Owner-requested cancellation: the provider first, then the local record (end of period). */
export async function cancelSubscription(deps: BillingDeps, organisationId: string) {
  const row = (
    await deps.privileged.query<Record<string, unknown>>(SUBSCRIPTION_SQL, [organisationId])
  ).rows[0];
  if (!row) throw new BillingError("No subscription found.", "invalid");
  const state = toState(row);
  if (state.provider === "manual") {
    throw new BillingError("This plan is under an agreement. Contact us to change it.", "invalid");
  }
  if (state.status === "canceled" || state.cancelAtPeriodEnd) {
    throw new BillingError("The subscription is already set to end.", "invalid");
  }
  if (state.status === "trialing" || state.provider === "none") {
    throw new BillingError("There is no paid subscription to cancel.", "invalid");
  }
  const provider = deps.providers[state.provider as ProviderKind];
  if (!provider) throw new BillingError("The payment provider is not configured.", "configuration");
  if (state.externalSubscriptionId) {
    await provider.cancelSubscription(state.externalSubscriptionId, state.externalToken);
  }
  const now = deps.now?.() ?? new Date();
  return processBillingEvent(deps, {
    provider: provider.kind,
    id: `cancel:${organisationId}:${now.getTime()}`,
    type: "subscription.canceled",
    rawType: "cancel.requested",
    occurredAt: now,
    subscriptionId: state.externalSubscriptionId ?? undefined,
  });
}

/**
 * Scheduled housekeeping (billing-events queue): trial reminders and ends, scheduled cancellations,
 * ended grace periods, abandoned checkouts, and a provider refresh for subscriptions near renewal.
 */
export async function billingTick(deps: BillingDeps) {
  const db = deps.privileged;
  const reminders = await db.query<{ organisationId: string; trialEndsAt: string }>(
    `select organisation_id as "organisationId", trial_ends_at as "trialEndsAt" from public.subscriptions
     where status = 'trialing' and trial_ends_at between now() and now() + interval '3 days'`,
  );
  for (const r of reminders.rows) {
    await notify(db, {
      organisationId: r.organisationId,
      projectId: null,
      userIds: await ownersOf(db, r.organisationId),
      kind: "billing.notice",
      title: "Your trial ends soon",
      body: `The trial ends on ${new Date(r.trialEndsAt).toUTCString()}. Choose a plan to keep creating and running work.`,
      link: "settings/billing",
      dedupKey: `trial-ending:${r.organisationId}`,
    });
  }
  const ended = await db.query<{ organisationId: string; status: string }>(
    `update public.subscriptions set status = 'canceled', cancel_at_period_end = false
     where (status = 'trialing' and trial_ends_at <= now())
        or (status = 'active' and cancel_at_period_end and current_period_end <= now())
        or (status = 'past_due' and grace_ends_at <= now())
     returning organisation_id as "organisationId", status`,
  );
  for (const r of ended.rows) {
    await notify(db, {
      organisationId: r.organisationId,
      projectId: null,
      userIds: await ownersOf(db, r.organisationId),
      kind: "billing.notice",
      title: "Your subscription has ended",
      body: "Your data stays available to read and export. Choose a plan to create and run work again.",
      link: "settings/billing",
      dedupKey: `ended:${r.organisationId}:${new Date().toISOString().slice(0, 10)}`,
    });
  }
  const expired = await db.query(
    `update public.billing_checkouts set status = 'expired'
     where status = 'pending' and created_at < now() - interval '1 day' returning id`,
  );
  const due = await db.query<{ organisationId: string }>(
    `select organisation_id as "organisationId" from public.subscriptions
     where external_subscription_id is not null and provider = any($1)
       and (status = 'past_due' or current_period_end < now() + interval '1 day')
     order by updated_at limit 50`,
    [Object.keys(deps.providers)],
  );
  let refreshed = 0;
  for (const r of due.rows) {
    try {
      if (await refreshSubscription(deps, r.organisationId)) refreshed++;
    } catch {
      // Provider outages are retried on the next tick.
    }
  }
  return {
    reminders: reminders.rows.length,
    ended: ended.rows.length,
    expiredCheckouts: expired.rows.length,
    refreshed,
  };
}
