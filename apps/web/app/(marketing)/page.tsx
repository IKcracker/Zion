import { Button } from "@zion/ui/components/button";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { cn } from "@zion/ui/lib/utils";
import {
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  Download,
  FileText,
  KeyRound,
  LifeBuoy,
  Lock,
  Network,
  ScrollText,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { HeroPreview } from "@/components/hero-preview";
import { Eyebrow, SectionHeader } from "@/components/marketing";

/** Systems Zion connects to (named, not endorsements): see /integrations. */
const WORKS_WITH = [
  "OpenAI",
  "Anthropic",
  "Model Context Protocol",
  "Zoho Desk",
  "GitHub",
  "Webhooks",
];

const STEPS = [
  {
    title: "Model your clients",
    body: "Create a client and a project with its environments. Access follows the project.",
  },
  {
    title: "Connect your AI",
    body: "Add OpenAI or Anthropic with your own key, and register the MCP servers you use.",
  },
  {
    title: "Teach it the project",
    body: "Upload specifications, runbooks and decisions. They stay with the organisation.",
  },
  {
    title: "Ask, investigate, automate",
    body: "Answers cite their sources; replies and risky actions wait for a person.",
  },
];

const PRINCIPLES = [
  {
    icon: Lock,
    title: "Isolation in the database",
    body: "Client data is separated by row-level security, not only in the interface.",
  },
  {
    icon: KeyRound,
    title: "Credentials stay on the server",
    body: "Provider keys and MCP tokens are encrypted and never sent to the browser.",
  },
  {
    icon: UserCheck,
    title: "A second person approves",
    body: "Sensitive actions need human approval, and nobody approves their own.",
  },
  {
    icon: ShieldCheck,
    title: "Retrieved content is data",
    body: "Documents and tool output are never treated as instructions to the model.",
  },
  {
    icon: ScrollText,
    title: "Append-only audit history",
    body: "Every important change is recorded and cannot be edited afterwards.",
  },
  {
    icon: Download,
    title: "Your data, exportable",
    body: "Owners can export everything or schedule deletion at any time.",
  },
];

export default function Home() {
  return (
    <main id="main" className="flex flex-1 flex-col">
      {/* ── Hero ───────────────────────────────────────────── */}
      <section className="relative isolate overflow-hidden">
        <div aria-hidden className="absolute inset-0 -z-10 bg-glow" />
        <div aria-hidden className="absolute inset-0 -z-10 bg-grid" />
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center gap-7 px-6 pt-16 pb-12 text-center sm:pt-24">
          <Link
            href="/docs/getting-started"
            className="group inline-flex items-center gap-2 rounded-full border border-border bg-surface/80 py-1 pr-3 pl-1 text-xs font-medium shadow-card backdrop-blur transition-colors hover:border-border-strong"
          >
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-primary">New</span>
            One MCP gateway for every client project
            <ArrowRight
              aria-hidden
              className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5"
            />
          </Link>
          <h1 className="text-gradient max-w-4xl pb-1 text-4xl leading-[1.05] font-semibold tracking-tight sm:text-6xl lg:text-7xl">
            Intelligence across every system.
          </h1>
          <p className="-mt-3 text-lg font-medium text-foreground/80 sm:text-xl">
            Connect any system. Manage every project. Empower every developer.
          </p>
          <p className="max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
            Zion is the AI operations platform for technology teams: client projects, MCP
            connections, AI providers, project knowledge, support investigations and automation in
            one secure place, with strict isolation between clients.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Button asChild size="lg">
              <Link href="/register">
                Start your 14-day trial
                <ArrowRight aria-hidden />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/docs/getting-started">Read the setup guide</Link>
            </Button>
          </div>
          <ul className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
            {["No card needed", "Bring your own model keys", "Nothing deleted when it ends"].map(
              (item) => (
                <li key={item} className="flex items-center gap-1.5">
                  <Check aria-hidden className="size-4 text-success" />
                  {item}
                </li>
              ),
            )}
          </ul>
        </div>
        <div className="mx-auto w-full max-w-6xl px-6 pb-20">
          <HeroPreview />
        </div>
      </section>

      {/* ── Works with ─────────────────────────────────────── */}
      <section aria-labelledby="works-with" className="border-y border-border bg-surface/60">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center gap-5 px-6 py-10">
          <h2 id="works-with" className="text-sm text-muted-foreground">
            Works with the tools your team already uses
          </h2>
          <ul className="flex flex-wrap items-center justify-center gap-x-10 gap-y-4">
            {WORKS_WITH.map((name) => (
              <li
                key={name}
                translate="no"
                className="text-lg font-semibold tracking-tight text-muted-foreground"
              >
                {name}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ── Bento features ─────────────────────────────────── */}
      <section aria-labelledby="capabilities" className="mx-auto w-full max-w-6xl px-6 py-24">
        <SectionHeader
          id="capabilities"
          eyebrow="Platform"
          title="Everything a delivery team needs around its AI"
          description="One workspace per organisation, with every client and project kept apart, and every model and tool call under the same policy."
        />
        <div className="mt-14 grid gap-4 md:grid-cols-6">
          <Bento
            className="md:col-span-4"
            icon={Network}
            title="One MCP gateway"
            body="Register each MCP server once, review its tools, and expose only what each project environment is allowed to use, to Zion's assistant and to your own AI clients."
          >
            <ToolPolicyVisual />
          </Bento>
          <Bento
            className="md:col-span-2"
            icon={Sparkles}
            title="OpenAI and Anthropic, one policy"
            body="Bring your own keys. Every model call runs through the same budgets and audit trail."
          >
            <BudgetVisual />
          </Bento>
          <Bento
            className="md:col-span-2"
            icon={BookOpen}
            title="Knowledge that stays"
            body="Specifications, runbooks and decisions belong to the organisation, not to one conversation or vendor."
          >
            <CitationVisual />
          </Bento>
          <Bento
            className="md:col-span-4"
            icon={LifeBuoy}
            title="Evidence-based support"
            body="Investigations collect logs, payloads, code and documents, then separate verified facts from hypotheses. Replies wait for human approval."
          >
            <EvidenceVisual />
          </Bento>
          <Bento
            className="md:col-span-3"
            icon={Bot}
            title="Agents and workflows"
            body="Agents with limits on steps, time and cost, chained into workflows with approval steps. They act as a named person, never with more access."
          >
            <WorkflowVisual />
          </Bento>
          <Bento
            className="md:col-span-3"
            icon={FileText}
            title="Reports from real data"
            body="Scheduled project reports built from recorded activity. AI may summarise the figures but never invents them."
          >
            <ReportVisual />
          </Bento>
        </div>
        <div className="mt-10 flex justify-center">
          <Button asChild variant="outline">
            <Link href="/features">
              See every feature
              <ArrowRight aria-hidden />
            </Link>
          </Button>
        </div>
      </section>

      {/* ── How it works ───────────────────────────────────── */}
      <section aria-labelledby="how" className="border-y border-border bg-surface/60">
        <div className="mx-auto w-full max-w-6xl px-6 py-24">
          <SectionHeader
            id="how"
            eyebrow="How it works"
            title="From sign-up to a grounded answer"
            description="Four steps from an empty workspace to answers about a real client project."
          />
          <ol className="mt-14 grid gap-8 md:grid-cols-4 md:gap-6">
            {STEPS.map((step, i) => (
              <li key={step.title} className="grid content-start gap-3">
                <div className="flex items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-sm font-semibold text-primary tabular-nums shadow-card">
                    {i + 1}
                  </span>
                  {i < STEPS.length - 1 && (
                    <span aria-hidden className="hidden h-px flex-1 bg-border md:block" />
                  )}
                </div>
                <h3 className="font-semibold">{step.title}</h3>
                <p className="text-sm leading-relaxed text-muted-foreground">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ── Security ───────────────────────────────────────── */}
      <section aria-labelledby="security" className="mx-auto w-full max-w-6xl px-6 py-24">
        <div className="grid gap-12 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
          <div className="grid content-start gap-5">
            <Eyebrow>Security</Eyebrow>
            <h2 id="security" className="text-3xl font-semibold tracking-tight sm:text-4xl">
              Built for client data from the first table
            </h2>
            <p className="leading-relaxed text-muted-foreground">
              Agencies hold other companies&apos; systems and secrets. Zion is designed so that one
              client&apos;s data, credentials and conversations never reach another&apos;s.
            </p>
            <div>
              <Button asChild variant="outline">
                <Link href="/docs/security">
                  How Zion protects your data
                  <ArrowRight aria-hidden />
                </Link>
              </Button>
            </div>
          </div>
          <ul className="grid gap-4 sm:grid-cols-2">
            {PRINCIPLES.map(({ icon: Icon, title, body }) => (
              <li
                key={title}
                className="grid content-start gap-2 rounded-xl border border-border bg-surface p-5 shadow-card"
              >
                <span
                  aria-hidden
                  className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary"
                >
                  <Icon className="size-4" />
                </span>
                <h3 className="font-semibold">{title}</h3>
                <p className="text-sm leading-relaxed text-muted-foreground">{body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ── Closing call to action ─────────────────────────── */}
      <section className="mx-auto w-full max-w-6xl px-6 pb-24">
        <div className="relative isolate overflow-hidden rounded-2xl border border-border bg-surface px-6 py-16 text-center shadow-elevated sm:px-16">
          <div aria-hidden className="absolute inset-0 -z-10 bg-glow" />
          <div aria-hidden className="absolute inset-0 -z-10 bg-grid opacity-60" />
          <h2 className="text-gradient mx-auto max-w-2xl pb-1 text-3xl font-semibold tracking-tight sm:text-4xl">
            Try every Professional feature free for 14 days
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-muted-foreground">
            Set up your first client project in minutes. No card needed, and nothing is deleted when
            the trial ends.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Button asChild size="lg">
              <Link href="/register">
                Create your workspace
                <ArrowRight aria-hidden />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/pricing">See pricing</Link>
            </Button>
          </div>
        </div>
      </section>
    </main>
  );
}

/* ── Bento cell and its small pictures ────────────────────────────────────── */

function Bento({
  icon: Icon,
  title,
  body,
  className,
  children,
}: {
  icon: typeof Network;
  title: string;
  body: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <article
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-card transition-[border-color,box-shadow] duration-300 hover:border-border-strong hover:shadow-elevated",
        className,
      )}
    >
      {/* Decorative: the words below carry the meaning. */}
      <div
        aria-hidden
        className="relative flex min-h-44 items-center justify-center overflow-hidden border-b border-border bg-background/60 p-6"
      >
        <div className="absolute inset-0 bg-grid opacity-50" />
        <div className="relative w-full">{children}</div>
      </div>
      <div className="grid gap-2 p-6">
        <h3 className="flex items-center gap-2 font-semibold">
          <Icon aria-hidden className="size-4 text-primary" />
          {title}
        </h3>
        <p className="text-sm leading-relaxed text-muted-foreground">{body}</p>
      </div>
    </article>
  );
}

const visualCard = "rounded-lg border border-border bg-surface shadow-card";

function ToolPolicyVisual() {
  const tools = [
    { name: "orders.search", rule: "Allowed", tone: "success" as const },
    { name: "orders.refund", rule: "Needs approval", tone: "warning" as const },
    { name: "customers.delete", rule: "Blocked", tone: "error" as const },
  ];
  return (
    <div className={cn(visualCard, "mx-auto grid max-w-md divide-y divide-border text-sm")}>
      {tools.map((tool) => (
        <div key={tool.name} className="flex items-center justify-between gap-3 px-4 py-2.5">
          <span className="font-mono text-xs">{tool.name}</span>
          <StatusBadge tone={tool.tone}>{tool.rule}</StatusBadge>
        </div>
      ))}
    </div>
  );
}

function BudgetVisual() {
  return (
    <div className={cn(visualCard, "mx-auto grid max-w-56 gap-2 p-4 text-sm")}>
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>Monthly AI budget</span>
        <span className="tabular-nums">68%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full w-[68%] rounded-full bg-brand" />
      </div>
      <div className="flex justify-between font-mono text-xs">
        <span>$340</span>
        <span className="text-muted-foreground">of $500</span>
      </div>
    </div>
  );
}

function CitationVisual() {
  return (
    <div className={cn(visualCard, "mx-auto grid max-w-60 gap-2 p-4 text-xs")}>
      <p className="leading-relaxed">
        Retries back off for up to five minutes, then the job moves to the failed queue.
      </p>
      <span className="inline-flex w-fit items-center gap-1 rounded-sm bg-primary/10 px-1.5 py-0.5 font-mono text-primary">
        <FileText className="size-3" />
        runbook.md · §4
      </span>
    </div>
  );
}

function EvidenceVisual() {
  return (
    <div className="mx-auto grid max-w-xl gap-3 text-xs sm:grid-cols-2">
      <div className={cn(visualCard, "grid gap-1.5 p-3")}>
        <p className="font-medium tracking-wide text-muted-foreground uppercase">Fact</p>
        <p>500 when customerId is null</p>
        <span className="w-fit rounded-sm bg-primary/10 px-1.5 py-0.5 font-mono text-primary">
          E1 · api.log
        </span>
      </div>
      <div className="grid gap-1.5 rounded-lg border border-dashed border-border-strong bg-surface/50 p-3">
        <p className="font-medium tracking-wide text-muted-foreground uppercase">Hypothesis</p>
        <p>Guest checkout skipped the order service</p>
        <span className="text-muted-foreground">Not verified</span>
      </div>
    </div>
  );
}

function WorkflowVisual() {
  const steps = ["Ticket in", "Agent investigates", "Person approves", "Reply sent"];
  return (
    <ol className="mx-auto flex flex-wrap items-center justify-center gap-1.5 text-xs lg:flex-nowrap">
      {steps.map((step, i) => (
        <li key={step} className="flex items-center gap-2">
          <span
            className={cn(
              visualCard,
              "px-2.5 py-1.5 whitespace-nowrap",
              i === 2 && "border-warning/40 text-warning",
            )}
          >
            {step}
          </span>
          {i < steps.length - 1 && <ArrowRight className="size-3.5 text-muted-foreground" />}
        </li>
      ))}
    </ol>
  );
}

function ReportVisual() {
  const bars = [40, 62, 48, 75, 58, 82, 70];
  return (
    <div className={cn(visualCard, "mx-auto grid max-w-xs gap-3 p-4")}>
      <div className="flex items-end gap-1.5" style={{ height: 72 }}>
        {bars.map((h, i) => (
          <span key={i} className="flex-1 rounded-t-sm bg-primary/70" style={{ height: `${h}%` }} />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Tickets closed per week · from recorded data</p>
    </div>
  );
}
