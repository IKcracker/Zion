import { StatusBadge } from "@zion/ui/components/status-badge";
import {
  BookOpen,
  FileText,
  LayoutDashboard,
  LifeBuoy,
  Plug,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { LogoMark } from "./logo";

const NAV = [
  { icon: LayoutDashboard, label: "Overview" },
  { icon: LifeBuoy, label: "Support Tickets", active: true },
  { icon: Sparkles, label: "AI Workspace" },
  { icon: BookOpen, label: "Knowledge Base" },
  { icon: Plug, label: "MCP Manager" },
  { icon: ShieldCheck, label: "Approvals", badge: 2 },
];

const FACTS = [
  { text: "The API returns 500 when customerId is null", source: "api.log", label: "E1" },
  {
    text: "createOrder reads customer.region without a null check",
    source: "orders.ts:42",
    label: "E2",
  },
];

/**
 * The hero picture: Zion's own interface, drawn with its own components, showing an investigation
 * that separates verified facts from a hypothesis and holds the reply for approval. Made-up
 * content, announced to screen readers as one image, and captioned as an illustration.
 */
export function HeroPreview() {
  return (
    <figure className="relative mx-auto w-full max-w-5xl">
      {/* The window sits on a soft brand-coloured light so it lifts off the page. */}
      <div
        aria-hidden
        className="absolute -inset-x-8 -top-8 -bottom-4 -z-10 rounded-[2rem] bg-[radial-gradient(60%_60%_at_50%_30%,color-mix(in_srgb,var(--brand)_30%,transparent),transparent_70%)] blur-2xl"
      />
      <div
        role="img"
        aria-label="Example investigation in Zion: two verified facts with their evidence, one hypothesis marked as not verified, and a reply draft waiting for a second person's approval."
        className="overflow-hidden rounded-xl border border-border-strong/60 bg-surface shadow-float"
      >
        <div aria-hidden>
          {/* Window bar */}
          <div className="flex items-center gap-2 border-b border-border bg-muted/60 px-4 py-2.5">
            <span className="size-2.5 rounded-full bg-border-strong" />
            <span className="size-2.5 rounded-full bg-border-strong" />
            <span className="size-2.5 rounded-full bg-border-strong" />
            <span className="mx-auto rounded-md bg-background/80 px-3 py-0.5 font-mono text-[11px] text-muted-foreground">
              Harbour Digital · Support Tickets · #1
            </span>
          </div>

          <div className="grid text-left text-sm md:grid-cols-[13rem_minmax(0,1fr)]">
            {/* Sidebar */}
            <div className="hidden flex-col gap-1 border-r border-border bg-surface p-3 md:flex">
              <div className="mb-2 flex items-center gap-2 px-2 py-1">
                <LogoMark className="size-5" />
                <span className="font-semibold">Zion</span>
              </div>
              {NAV.map(({ icon: Icon, label, active, badge }) => (
                <div
                  key={label}
                  className={
                    active
                      ? "flex items-center gap-2 rounded-md bg-primary/10 px-2 py-1.5 font-medium text-primary"
                      : "flex items-center gap-2 rounded-md px-2 py-1.5 text-muted-foreground"
                  }
                >
                  <Icon className="size-4" />
                  <span className="flex-1">{label}</span>
                  {badge && (
                    <span className="rounded-full bg-brand px-1.5 text-[11px] leading-5 font-medium text-brand-foreground">
                      {badge}
                    </span>
                  )}
                </div>
              ))}
            </div>

            {/* Investigation */}
            <div className="grid gap-4 bg-background/40 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-mono text-xs text-muted-foreground">
                    NWL · Order portal · High
                  </p>
                  <p className="text-base font-semibold">Orders without a customer fail with 500</p>
                </div>
                <StatusBadge tone="warning">Awaiting review</StatusBadge>
              </div>

              <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
                <div className="grid content-start gap-2">
                  <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    Verified facts
                  </p>
                  {FACTS.map((fact) => (
                    <div
                      key={fact.label}
                      className="rounded-lg border border-border bg-surface p-3 shadow-card"
                    >
                      <p>{fact.text}</p>
                      <p className="mt-2 inline-flex items-center gap-1.5 rounded-sm bg-primary/10 px-1.5 py-0.5 font-mono text-xs text-primary">
                        <FileText className="size-3" />
                        {fact.label} · {fact.source}
                      </p>
                    </div>
                  ))}
                  <p className="pt-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    Hypothesis
                  </p>
                  <div className="rounded-lg border border-dashed border-border-strong p-3">
                    <p>Guest checkout was enabled without updating the order service.</p>
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      Not verified · needs a deploy log
                    </p>
                  </div>
                </div>

                <div className="grid content-start gap-3 rounded-lg border border-border bg-surface p-4 shadow-card">
                  <p className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    <Sparkles className="size-3.5 text-primary" />
                    Reply draft
                  </p>
                  <p className="text-muted-foreground">
                    Thanks for the report. Orders placed without a customer currently fail; a fix
                    that checks for a missing customer is ready for review [E1][E2].
                  </p>
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <ShieldCheck className="size-4 text-success" />
                    Held for a second person
                  </div>
                  <div className="flex gap-2">
                    <span className="rounded-md bg-brand px-3 py-1.5 text-xs font-medium text-brand-foreground">
                      Approve and send
                    </span>
                    <span className="rounded-md border border-border px-3 py-1.5 text-xs font-medium">
                      Edit
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <figcaption className="mt-4 text-center text-xs text-muted-foreground">
        Illustration of an investigation in Zion, with example data.
      </figcaption>
    </figure>
  );
}
