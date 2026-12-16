import type { Metadata } from "next";
import Link from "next/link";
import { PageHero } from "@/components/marketing";

export const metadata: Metadata = {
  title: "Features",
  description:
    "Clients and projects, MCP gateway, multi-provider AI, knowledge, support, agents, workflows and reports.",
};

const GROUPS = [
  {
    title: "Clients, projects and environments",
    doc: "/docs/roles",
    points: [
      "Organisations, clients, projects and environments with their own configuration",
      "Six roles from owner to viewer, narrowed by client and project assignments",
      "Activity log of every important change",
    ],
  },
  {
    title: "MCP management",
    doc: "/docs/mcp",
    points: [
      "Register, test and health-check MCP servers per environment",
      "Tool discovery with risk classes, review and per-tool policies",
      "Approval requests with four-eyes rules for production",
      "A gateway that serves only reviewed tools to external MCP clients, with revocable tokens",
    ],
  },
  {
    title: "AI workspace",
    doc: "/docs/ai-workspace",
    points: [
      "OpenAI and Anthropic with your own encrypted keys",
      "Project-scoped conversations with organisation and project instructions",
      "Answers that cite their sources and separate facts from hypotheses",
      "Monthly budgets and cost breakdowns by project, client, person and agent",
    ],
  },
  {
    title: "Knowledge",
    doc: "/docs/knowledge",
    points: [
      "PDF, Word, Markdown and text documents with versions",
      "Organisation, client and project collections with access-checked search",
      "Project memory and architectural decision records",
    ],
  },
  {
    title: "Support and debugging",
    doc: "/docs/support",
    points: [
      "Tickets from GitHub, Zoho Desk or a signed webhook, routed to projects",
      "Investigations that gather evidence and propose tests and fixes",
      "Reply drafts and code proposals that always wait for human approval",
      "Resolutions published back into project knowledge",
    ],
  },
  {
    title: "Agents and workflows",
    doc: "/docs/agents-and-workflows",
    points: [
      "Eleven built-in agent templates, or your own",
      "Limits on steps, time, tokens and cost for every run",
      "Workflows with agent, tool, condition, approval and message steps",
      "Manual, scheduled and event triggers",
    ],
  },
  {
    title: "Reports and billing",
    doc: "/docs/reports-and-usage",
    points: [
      "Project reports from recorded activity, on demand or on a schedule",
      "Optional AI summaries that may only restate the report's figures",
      "Clear plan limits, a 14-day trial and data export at any time",
    ],
  },
];

export default function FeaturesPage() {
  return (
    <main id="main" className="flex-1">
      <PageHero
        eyebrow="Platform"
        title="Everything a technology team needs to run AI safely"
        description={
          <>
            Zion connects people, AI providers and the systems your clients already use, with
            policy, approval and isolation built into every path.
          </>
        }
      />
      <div className="mx-auto grid w-full max-w-6xl gap-10 px-6 py-16">
        <div className="grid gap-4 md:grid-cols-2">
          {GROUPS.map((group) => (
            <section
              key={group.title}
              className="grid content-start gap-3 rounded-lg border border-border bg-surface p-6"
            >
              <h2 className="text-lg font-semibold">{group.title}</h2>
              <ul className="grid gap-1.5 text-sm text-muted-foreground">
                {group.points.map((point) => (
                  <li key={point} className="flex gap-2">
                    <span aria-hidden className="text-primary">
                      •
                    </span>
                    {point}
                  </li>
                ))}
              </ul>
              <Link className="text-sm link" href={group.doc}>
                Read the guide
              </Link>
            </section>
          ))}
        </div>
      </div>
    </main>
  );
}
