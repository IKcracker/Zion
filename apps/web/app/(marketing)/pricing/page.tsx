import { Button } from "@zion/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Alert, Skeleton } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { cn } from "@zion/ui/lib/utils";
import { Check } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { publicGet } from "@/lib/api";
import { ENTITLEMENT_LABEL, formatPrice, LIMIT_KEYS } from "@/lib/format";
import type { Plan } from "@/lib/types";
import { PageHero } from "@/components/marketing";

export const metadata: Metadata = {
  title: "Pricing",
  description: "Plans for teams of every size, with a 14-day trial.",
};

const FAQ = [
  {
    q: "How does the trial work?",
    a: "Every new organisation gets 14 days of Professional without a card. Choose a plan before it ends to keep creating work; nothing is deleted when it ends.",
  },
  {
    q: "Are AI costs included?",
    a: "No. You connect your own OpenAI or Anthropic account and pay them directly, so there is no mark-up. Zion estimates the cost and lets you set monthly limits.",
  },
  {
    q: "What happens when I reach a limit?",
    a: "Creating more of that item is refused with a clear message; everything you already have keeps working. An owner can change the plan at any time.",
  },
  {
    q: "What if a payment fails?",
    a: "The plan keeps working for 7 days while the payment is retried. If it still fails, your data stays readable and exportable, and new work pauses until a plan is chosen.",
  },
  {
    q: "Can I cancel or leave?",
    a: "Cancel at any time; the plan runs to the end of the paid period. Owners can export all organisation data or schedule its deletion from settings.",
  },
];

export default function PricingPage() {
  return (
    <main id="main" className="flex-1">
      <PageHero
        eyebrow="Pricing"
        title="Simple plans for every team"
        description={
          <>
            Monthly plans per organisation. Every plan includes the MCP gateway, the AI workspace,
            knowledge, support tickets and reports. Prices exclude any applicable taxes.
          </>
        }
      />
      <div className="mx-auto grid w-full max-w-6xl gap-12 px-6 py-16">
        <Suspense
          fallback={
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-80" />
              ))}
            </div>
          }
        >
          <Plans />
        </Suspense>
        <section aria-labelledby="faq" className="grid gap-6">
          <h2 id="faq" className="text-2xl font-semibold tracking-tight">
            Questions
          </h2>
          <dl className="grid gap-6 md:grid-cols-2">
            {FAQ.map((item) => (
              <div key={item.q}>
                <dt className="font-medium">{item.q}</dt>
                <dd className="mt-1 text-sm text-muted-foreground">{item.a}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </main>
  );
}

async function Plans() {
  const plans = await publicGet<Plan[]>("/plans");
  if (!plans || plans.length === 0) {
    return <Alert tone="info">Plans are unavailable right now. Please try again shortly.</Alert>;
  }
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      {plans.map((plan) => (
        <Card
          key={plan.key}
          // Cards are equal height and each action sits on the same line, whatever the list length.
          className={cn(
            "flex flex-col",
            plan.key === "professional" && "border-primary/60 ring-1 ring-primary/30",
          )}
        >
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>{plan.name}</CardTitle>
              {/* A fact, not a sales label: the trial is 14 days of this plan. */}
              {plan.key === "professional" && (
                <StatusBadge tone="info">Your trial plan</StatusBadge>
              )}
            </div>
            <p className="text-3xl font-semibold tabular-nums">
              {formatPrice(plan.monthlyPriceCents, plan.currency)}
              {plan.monthlyPriceCents !== null && (
                <span className="text-sm font-normal text-muted-foreground"> / month</span>
              )}
            </p>
            <CardDescription>{plan.description}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-4">
            <ul className="grid gap-1.5 text-sm">
              {LIMIT_KEYS.map((key) => {
                const e = plan.entitlements.find((x) => x.key === key);
                if (!e) return null;
                return (
                  <li key={key}>
                    <span className="font-medium tabular-nums">
                      {e.limit === null ? "Unlimited" : e.limit === 0 ? "No" : e.limit}
                    </span>{" "}
                    {sentenceCase(ENTITLEMENT_LABEL[key] ?? key)}
                  </li>
                );
              })}
              {plan.entitlements
                .filter((e) => !LIMIT_KEYS.includes(e.key) && e.enabled)
                .map((e) => (
                  <li key={e.key} className="flex items-center gap-1.5">
                    <Check aria-hidden className="size-4 text-success" />
                    {ENTITLEMENT_LABEL[e.key] ?? e.key}
                  </li>
                ))}
            </ul>
            {!plan.selfServe && (
              <p className="text-sm text-muted-foreground">
                Start with a trial, then arrange an agreement with the Zion team through Feedback in
                your workspace.
              </p>
            )}
            <Button
              asChild
              className="mt-auto"
              variant={
                plan.key === "professional" ? "default" : plan.selfServe ? "secondary" : "outline"
              }
            >
              <Link href="/register">Start free trial</Link>
            </Button>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/** "Scheduled reports" → "scheduled reports", but "MCP connections" keeps its acronym. */
function sentenceCase(label: string) {
  return label.replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase());
}
