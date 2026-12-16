import { Button } from "@zion/ui/components/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@zion/ui/components/card";
import {
  BookOpen,
  Bot,
  FileText,
  LifeBuoy,
  Network,
  ShieldCheck,
  Sparkles,
  Workflow,
} from "lucide-react";
import Link from "next/link";

const CAPABILITIES = [
  {
    icon: Network,
    title: "One MCP gateway",
    body: "Register each MCP server once, review its tools, and expose only what each project environment is allowed to use — to Zion's assistant and to your own AI clients.",
  },
  {
    icon: BookOpen,
    title: "Project knowledge that stays",
    body: "Specifications, runbooks, decisions and project memory belong to the organisation, not to one conversation, employee or AI vendor.",
  },
  {
    icon: Sparkles,
    title: "OpenAI and Anthropic, one policy",
    body: "Bring your own keys. Every model call and tool call runs through the same policy engine, budgets and audit trail.",
  },
  {
    icon: LifeBuoy,
    title: "Evidence-based support",
    body: "Investigations collect logs, payloads, code and documents, then separate verified facts from hypotheses. Replies wait for human approval.",
  },
  {
    icon: Bot,
    title: "Agents and workflows",
    body: "Configurable agents with limits on steps, time and cost, chained into workflows with approval steps. They act as a named person, never with more access.",
  },
  {
    icon: FileText,
    title: "Reports from real data",
    body: "Scheduled project reports built from recorded activity. AI may summarise the figures but never invents them.",
  },
];

const STEPS = [
  "Create a client and a project with its environments",
  "Connect OpenAI or Anthropic with your own key",
  "Register MCP servers and review their tools",
  "Upload project documentation",
  "Ask questions and get answers that cite their sources",
];

const PRINCIPLES = [
  "Client data isolation enforced in the database, not only in the interface",
  "Credentials encrypted on the server and never sent to the browser",
  "Human approval for sensitive actions; nobody approves their own",
  "Retrieved content is treated as data, never as instructions",
  "Append-only audit history of every important change",
  "Export or delete your data at any time",
];

export default function Home() {
  return (
    <main className="flex flex-1 flex-col">
      <section className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-20">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-primary">
          AI infrastructure for every project
        </p>
        <h1 className="max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">
          Stop re-explaining your client projects to every AI tool.
        </h1>
        <p className="max-w-2xl text-lg text-muted-foreground">
          Zion gives software agencies, implementation partners and IT teams one secure place for
          client projects, MCP connections, AI providers, project knowledge, support investigations
          and automation — with strict isolation between clients.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link href="/register">Start a 14-day trial</Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href="/docs/getting-started">Read the setup guide</Link>
          </Button>
        </div>
      </section>

      <section aria-labelledby="capabilities" className="border-y border-border bg-surface">
        <div className="mx-auto grid w-full max-w-6xl gap-6 px-6 py-16">
          <h2 id="capabilities" className="text-2xl font-semibold tracking-tight">
            Everything a delivery team needs around its AI
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {CAPABILITIES.map(({ icon: Icon, title, body }) => (
              <Card key={title}>
                <CardHeader>
                  <Icon aria-hidden className="size-5 text-primary" />
                  <CardTitle>{title}</CardTitle>
                  <CardDescription>{body}</CardDescription>
                </CardHeader>
              </Card>
            ))}
          </div>
          <Link className="text-sm text-primary hover:underline" href="/features">
            See all features
          </Link>
        </div>
      </section>

      <section className="mx-auto grid w-full max-w-6xl gap-10 px-6 py-16 md:grid-cols-2">
        <div className="grid content-start gap-4">
          <h2 className="text-2xl font-semibold tracking-tight">
            From sign-up to a grounded answer
          </h2>
          <ol className="grid gap-3">
            {STEPS.map((step, i) => (
              <li key={step} className="flex gap-3 text-sm">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                  {i + 1}
                </span>
                <span className="pt-0.5">{step}</span>
              </li>
            ))}
          </ol>
        </div>
        <div className="grid content-start gap-4">
          <h2 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <ShieldCheck aria-hidden className="size-6 text-primary" />
            Built for client data
          </h2>
          <ul className="grid gap-2 text-sm">
            {PRINCIPLES.map((p) => (
              <li key={p} className="flex gap-2">
                <span aria-hidden className="text-primary">
                  •
                </span>
                {p}
              </li>
            ))}
          </ul>
          <Link className="text-sm text-primary hover:underline" href="/docs/security">
            How Zion protects your data
          </Link>
        </div>
      </section>

      <section className="border-t border-border bg-surface">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-12">
          <div className="flex items-center gap-3">
            <Workflow aria-hidden className="size-6 text-primary" />
            <p className="text-lg font-medium">Try every Professional feature free for 14 days.</p>
          </div>
          <div className="flex gap-3">
            <Button asChild>
              <Link href="/register">Create an account</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/pricing">See pricing</Link>
            </Button>
          </div>
        </div>
      </section>
    </main>
  );
}
