import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Alert, EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { cn } from "@zion/ui/lib/utils";
import { Check, Minus } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { cancelSubscription, refreshBilling, startCheckout } from "@/app/commercial-actions";
import { ActionForm } from "@/components/action-form";
import { EntitlementMeter, featuresOf, limitsOf, PlanNotice } from "@/components/billing";
import { ListSkeleton, PageHeader } from "@/components/page";
import { apiGet } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import {
  BILLING_OUTCOME_TONE,
  ENTITLEMENT_LABEL,
  formatDate,
  formatDateTime,
  formatPrice,
  label,
  SUBSCRIPTION_TONE,
} from "@/lib/format";
import type { BillingDetail, OrganisationPlan, Plan } from "@/lib/types";

export const metadata: Metadata = { title: "Billing" };

type Props = PageProps<"/w/[orgSlug]/settings/billing">;

export default function BillingPage({ params, searchParams }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Plan and billing"
        description="Your plan sets the limits below. Every member can see them; only an owner can change the plan."
      />
      <Suspense fallback={<ListSkeleton rows={6} />}>
        <Billing params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Billing({ params, searchParams }: Props) {
  const { orgSlug } = await params;
  const { reference } = await searchParams;
  const org = await getWorkspace(orgSlug);
  const owner = org.role === "owner";
  const [plan, plans, detail] = await Promise.all([
    apiGet<OrganisationPlan>(`/organisations/${org.id}/plan`),
    apiGet<Plan[]>("/plans"),
    owner ? apiGet<BillingDetail>(`/organisations/${org.id}/billing`) : null,
  ]);
  const base = `/w/${org.slug}`;
  const paid = plan.provider === "simulated" || plan.provider === "paystack";
  const canCancel =
    owner &&
    paid &&
    plan.status !== "canceled" &&
    plan.status !== "trialing" &&
    !plan.cancelAtPeriodEnd;

  return (
    <div className="grid gap-6">
      <PlanNotice plan={plan} base={base} />
      {typeof reference === "string" && plan.status !== "active" && (
        <Alert tone="info">
          Thank you. The plan changes as soon as the payment provider confirms the payment, which
          usually takes a few seconds. Refresh this page if it has not changed.
        </Alert>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>{plan.planName}</CardTitle>
            <StatusBadge tone={SUBSCRIPTION_TONE[plan.status]}>{label(plan.status)}</StatusBadge>
            {plan.cancelAtPeriodEnd && (
              <StatusBadge tone="warning">Ends at period close</StatusBadge>
            )}
          </div>
          <CardDescription>
            {plan.status === "trialing" && plan.trialEndsAt
              ? `Trial until ${formatDate(plan.trialEndsAt)}.`
              : plan.status === "past_due"
                ? `Payment failed; the plan keeps working until ${formatDate(plan.graceEndsAt)}.`
                : plan.currentPeriodEnd
                  ? `${plan.cancelAtPeriodEnd ? "Ends" : "Renews"} on ${formatDate(plan.currentPeriodEnd)}.`
                  : plan.provider === "manual"
                    ? "Arranged by agreement."
                    : "No renewal date."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6">
          <div className="grid gap-4 sm:grid-cols-2">
            {limitsOf(plan.entitlements).map((e) => (
              <EntitlementMeter key={e.key} entitlement={e} />
            ))}
          </div>
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {featuresOf(plan.entitlements).map((e) => (
              <li key={e.key} className="flex items-center gap-1.5">
                {e.enabled ? (
                  <Check className="size-4 text-success" aria-hidden />
                ) : (
                  <Minus className="size-4 text-muted-foreground" aria-hidden />
                )}
                <span className={cn(!e.enabled && "text-muted-foreground")}>
                  {ENTITLEMENT_LABEL[e.key] ?? e.key}
                  <span className="sr-only">{e.enabled ? " included" : " not included"}</span>
                </span>
              </li>
            ))}
          </ul>
          {owner && (canCancel || paid) && (
            <div className="flex flex-wrap gap-2">
              {paid && (
                <ActionForm
                  action={refreshBilling.bind(null, org.id)}
                  submitLabel="Refresh from provider"
                  variant="outline"
                  size="sm"
                  inline
                />
              )}
              {canCancel && (
                <ActionForm
                  action={cancelSubscription.bind(null, org.id)}
                  submitLabel="Cancel subscription"
                  variant="ghost"
                  size="sm"
                  inline
                  confirm="Cancel the subscription? It stays active until the end of the current period, then new work pauses until a plan is chosen."
                />
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <section aria-labelledby="plans-heading" className="grid gap-3">
        <h2 id="plans-heading" className="text-base font-semibold">
          Plans
        </h2>
        {!owner && (
          <p className="text-sm text-muted-foreground">Only an owner can change the plan.</p>
        )}
        {owner && !plan.checkout.available && (
          <p className="text-sm text-muted-foreground">
            Online payment is not available yet. Contact the Zion team to arrange a plan.
          </p>
        )}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {plans.map((p) => {
            const current = p.key === plan.planKey && plan.status !== "canceled";
            const chosen = current && plan.status !== "trialing";
            return (
              <Card key={p.key} className={cn("flex flex-col", current && "border-primary/50")}>
                <CardHeader>
                  <CardTitle>{p.name}</CardTitle>
                  <p className="text-2xl font-semibold tabular-nums">
                    {formatPrice(p.monthlyPriceCents, p.currency)}
                    {p.monthlyPriceCents !== null && (
                      <span className="text-sm font-normal text-muted-foreground"> / month</span>
                    )}
                  </p>
                  <CardDescription>{p.description}</CardDescription>
                </CardHeader>
                <CardContent className="mt-auto grid gap-3">
                  <ul className="grid gap-1 text-sm">
                    {limitsOf(p.entitlements).map((e) => (
                      <li key={e.key}>
                        {e.limit === null ? "Unlimited" : e.limit}{" "}
                        {ENTITLEMENT_LABEL[e.key]?.toLowerCase()}
                      </li>
                    ))}
                  </ul>
                  {chosen ? (
                    <StatusBadge tone="success" className="w-fit">
                      Current plan
                    </StatusBadge>
                  ) : owner &&
                    p.selfServe &&
                    plan.checkout.available &&
                    !plan.deletionScheduledFor ? (
                    <ActionForm
                      action={startCheckout.bind(null, org.id, p.key)}
                      submitLabel={current ? `Subscribe to ${p.name}` : `Choose ${p.name}`}
                      pendingLabel="Opening checkout…"
                      quiet
                    />
                  ) : !p.selfServe ? (
                    <p className="text-sm text-muted-foreground">Arranged with the Zion team.</p>
                  ) : null}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      {detail && (
        <Card>
          <CardHeader>
            <CardTitle>Billing events</CardTitle>
            <CardDescription>
              Signed messages from the payment provider. Duplicates and events for other checkouts
              are recorded but not applied.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {detail.events.length === 0 ? (
              <EmptyState title="No billing events yet" />
            ) : (
              <ul className="divide-y divide-border text-sm">
                {detail.events.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                    <span className="font-mono text-xs">{e.eventType}</span>
                    <StatusBadge tone={BILLING_OUTCOME_TONE[e.outcome]}>
                      {label(e.outcome)}
                    </StatusBadge>
                    {e.detail && <span className="text-muted-foreground">{e.detail}</span>}
                    <span className="ml-auto text-xs text-muted-foreground">
                      {formatDateTime(e.receivedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
