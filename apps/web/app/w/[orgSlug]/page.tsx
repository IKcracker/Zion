import { isAdminRole } from "@zion/auth/permissions";
import { Button } from "@zion/ui/components/button";
import { Skeleton } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { cn } from "@zion/ui/lib/utils";
import type { Metadata } from "next";
import {
  AlertTriangle,
  BookOpen,
  Bot,
  Building2,
  Check,
  Circle,
  FolderKanban,
  Gauge,
  LifeBuoy,
  Plug,
  ShieldCheck,
  Sparkles,
  Workflow,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Panel, PanelEmpty, PanelLink } from "@/components/panel";
import { apiGet, qs } from "@/lib/api";
import { getAttention, getWorkspace } from "@/lib/data";
import {
  describeAudit,
  formatDate,
  formatDateTime,
  formatUsd,
  HEALTH_TONE,
  healthLabel,
  label,
  MCP_HEALTH_TONE,
  ROLE_LABEL,
  statusTone,
} from "@/lib/format";
import type {
  Attention,
  AuditEntry,
  AutomationSummary,
  Client,
  McpConnection,
  Onboarding,
  Project,
  UsageSummary,
} from "@/lib/types";

export const metadata: Metadata = { title: "Overview" };

export default function OverviewPage({ params }: PageProps<"/w/[orgSlug]">) {
  return (
    <Suspense fallback={<OverviewSkeleton />}>
      <Overview params={params} />
    </Suspense>
  );
}

function OverviewSkeleton() {
  return (
    <div className="grid gap-6">
      <Skeleton className="h-9 w-64" />
      <Skeleton className="h-28" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Skeleton className="h-80" />
        <Skeleton className="h-80" />
      </div>
    </div>
  );
}

const INACTIVE_PROJECT = ["archived", "cancelled", "completed"];
const FAILED_RUN = ["failed", "timed_out"];

/**
 * The organisation overview: what state everything is in and what is waiting for someone. Every
 * figure comes from the API, which scopes it to what the signed-in person may see; a source that
 * is unavailable hides its figure instead of showing a zero.
 */
async function Overview({ params }: Pick<PageProps<"/w/[orgSlug]">, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const scope = qs({ organisationId: org.id });
  const admin = isAdminRole(org.role);
  const [clients, projects, onboarding, attention, automation, usage, connections, activity] =
    await Promise.all([
      apiGet<Client[]>(`/clients${scope}`),
      apiGet<Project[]>(`/projects${scope}`),
      apiGet<Onboarding>(`/organisations/${org.id}/onboarding`).catch(() => null),
      getAttention(org.id).catch(() => null),
      apiGet<AutomationSummary>(`/organisations/${org.id}/automation/summary`).catch(() => null),
      apiGet<UsageSummary>(`/usage${scope}`).catch(() => null),
      apiGet<McpConnection[]>(`/mcp-connections${scope}`).catch(() => null),
      admin ? apiGet<AuditEntry[]>(`/audit-logs${scope}`).catch(() => null) : null,
    ]);
  const base = `/w/${org.slug}`;
  const activeProjects = projects.filter((p) => !INACTIVE_PROJECT.includes(p.status));
  const activeClients = clients.filter((c) => c.status === "active");
  const approvals = attention
    ? attention.toolApprovals +
      attention.workflowApprovals +
      attention.replyApprovals +
      attention.codeProposals
    : null;
  const agentRuns = automation?.agentRuns.reduce((sum, r) => sum + r.count, 0) ?? null;
  const failedRuns =
    automation?.agentRuns
      .filter((r) => FAILED_RUN.includes(r.status))
      .reduce((sum, r) => sum + r.count, 0) ?? 0;
  const liveConnections = connections?.filter((c) => c.status === "active") ?? [];
  const healthy = liveConnections.filter((c) => c.healthStatus === "healthy").length;
  const spend = usage ? (admin ? usage.organisationSpend : usage.mySpend) : null;
  const budget = usage?.limits.find((l) => l.projectId === null)?.monthlyCostUsd ?? null;

  const candidates: (Metric | false | null)[] = [
    {
      label: "Active clients",
      value: activeClients.length,
      note: `${clients.length} in total`,
      href: `${base}/clients`,
      icon: Building2,
    },
    {
      label: "Active projects",
      value: activeProjects.length,
      note: `${projects.filter((p) => p.health === "at_risk" || p.health === "off_track").length} at risk or off track`,
      href: `${base}/projects`,
      icon: FolderKanban,
    },
    connections && {
      label: "MCP servers",
      value: liveConnections.length,
      note:
        liveConnections.length === 0
          ? "None connected"
          : `${healthy} of ${liveConnections.length} healthy`,
      tone: healthy < liveConnections.length ? "warning" : undefined,
      href: `${base}/mcp`,
      icon: Plug,
    },
    attention && {
      label: "Open tickets",
      value: attention.openTickets,
      note: `${attention.ticketsAwaitingReview} awaiting review`,
      href: `${base}/tickets`,
      icon: LifeBuoy,
    },
    approvals !== null && {
      label: "Pending approvals",
      value: approvals,
      note: approvals > 0 ? "Waiting for a decision" : "Nothing waiting",
      tone: approvals > 0 ? "warning" : undefined,
      href: `${base}/approvals`,
      icon: ShieldCheck,
    },
    agentRuns !== null && {
      label: "Agent runs",
      value: agentRuns,
      note: failedRuns > 0 ? `${failedRuns} failed, last 7 days` : "Last 7 days",
      tone: failedRuns > 0 ? "error" : undefined,
      href: `${base}/agents`,
      icon: Bot,
    },
    spend !== null && {
      label: admin ? "AI spend" : "Your AI spend",
      value: formatUsd(spend),
      note: budget ? `of ${formatUsd(budget)} monthly budget` : "This month",
      tone: budget && spend >= budget ? "error" : undefined,
      href: `${base}/usage`,
      icon: Gauge,
      meter: admin && budget ? Math.min(spend / budget, 1) : undefined,
    },
  ];
  const metrics = candidates.filter((m): m is Metric => Boolean(m));

  const recent = [...projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  const showSetup = onboarding && onboarding.completed < onboarding.total;

  return (
    <div className="grid gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1">
          <h1 className="text-xl font-semibold tracking-tight">Overview</h1>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {org.name}
            <span aria-hidden>·</span>
            {ROLE_LABEL[org.role] ?? org.role}
            {!admin && (
              <>
                <span aria-hidden>·</span>
                You see the clients and projects you are assigned to
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={`${base}/tickets`}>
              <LifeBuoy aria-hidden />
              Support tickets
            </Link>
          </Button>
          <Button asChild size="sm">
            <Link href={`${base}/ai`}>
              <Sparkles aria-hidden />
              Ask the AI
            </Link>
          </Button>
        </div>
      </header>

      <MetricStrip metrics={metrics} />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-6">
          <NeedsAttention
            base={base}
            attention={attention}
            approvals={approvals ?? 0}
            failures={automation?.failures ?? []}
            projects={activeProjects}
          />
          <Panel
            id="recent-projects"
            title="Projects"
            description="Most recently updated"
            action={<PanelLink href={`${base}/projects`}>All projects</PanelLink>}
          >
            {recent.length === 0 ? (
              <PanelEmpty>
                No projects yet.{" "}
                <Link className="link" href={`${base}/clients`}>
                  Add a client
                </Link>{" "}
                to start one.
              </PanelEmpty>
            ) : (
              <ProjectTable base={base} projects={recent} />
            )}
          </Panel>
        </div>

        <div className="grid min-w-0 gap-6">
          {showSetup && <SetupPanel onboarding={onboarding} base={base} />}
          <QuickActions base={base} />
          {connections && <IntegrationHealth base={base} connections={liveConnections} />}
          {activity && (
            <Panel
              id="recent-activity"
              title="Recent activity"
              action={<PanelLink href={`${base}/activity`}>View all</PanelLink>}
            >
              {activity.length === 0 ? (
                <PanelEmpty>Nothing recorded yet.</PanelEmpty>
              ) : (
                <ol className="divide-y divide-border">
                  {activity.slice(0, 6).map((entry) => (
                    <li key={entry.id} className="grid gap-0.5 px-4 py-2.5">
                      <p className="truncate text-[13px]">{describeAudit(entry)}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {entry.actorName || entry.actorEmail || "System"} ·{" "}
                        <time dateTime={entry.createdAt}>{formatDateTime(entry.createdAt)}</time>
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

interface Metric {
  label: string;
  value: ReactNode;
  note: string;
  href: string;
  icon: LucideIcon;
  tone?: "warning" | "error";
  /** 0–1: how much of a budget is used. */
  meter?: number;
}

/** The key figures in one bordered strip (Vercel's overview pattern), each a link to its page. */
function MetricStrip({ metrics }: { metrics: Metric[] }) {
  return (
    <section aria-label="Key figures" className="overflow-hidden rounded-lg border border-border">
      {/* Flex rather than grid, so a short last row stretches instead of leaving gaps. */}
      <ul className="flex flex-wrap gap-px bg-border">
        {metrics.map(({ label: name, value, note, href, icon: Icon, tone, meter }) => (
          <li
            key={name}
            className="grow basis-[45%] bg-surface sm:basis-[30%] lg:basis-[22%] xl:basis-0"
          >
            <Link
              href={href}
              className="group flex h-full flex-col gap-2 p-4 transition-colors hover:bg-muted/50"
            >
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Icon aria-hidden className="size-3.5" />
                {name}
              </span>
              <span className="text-2xl font-semibold tracking-tight tabular-nums">{value}</span>
              {meter !== undefined && (
                <span aria-hidden className="h-1 overflow-hidden rounded-full bg-muted">
                  <span
                    className={cn(
                      "block h-full rounded-full",
                      meter >= 1 ? "bg-destructive" : meter >= 0.8 ? "bg-warning" : "bg-primary",
                    )}
                    style={{ width: `${Math.round(meter * 100)}%` }}
                  />
                </span>
              )}
              <span
                className={cn(
                  "text-xs",
                  tone === "error"
                    ? "text-destructive"
                    : tone === "warning"
                      ? "text-warning"
                      : "text-muted-foreground",
                )}
              >
                {note}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Everything that needs a person, most urgent first. */
function NeedsAttention({
  base,
  attention,
  approvals,
  failures,
  projects,
}: {
  base: string;
  attention: Attention | null;
  approvals: number;
  failures: AutomationSummary["failures"];
  projects: Project[];
}) {
  const rows: {
    key: string;
    icon: LucideIcon;
    tone: string;
    title: string;
    meta: string;
    href: string;
  }[] = [];
  if (approvals > 0) {
    rows.push({
      key: "approvals",
      icon: ShieldCheck,
      tone: "text-warning",
      title: `${approvals} ${approvals === 1 ? "action is" : "actions are"} waiting for approval`,
      meta: "Tool calls, customer replies, code changes and workflow steps",
      href: `${base}/approvals`,
    });
  }
  if (attention && attention.ticketsAwaitingReview > 0) {
    rows.push({
      key: "review",
      icon: LifeBuoy,
      tone: "text-primary",
      title: `${attention.ticketsAwaitingReview} ${attention.ticketsAwaitingReview === 1 ? "ticket is" : "tickets are"} awaiting review`,
      meta: "Investigation finished; a person decides what happens next",
      href: `${base}/tickets`,
    });
  }
  for (const failure of failures.slice(0, 4)) {
    rows.push({
      key: `${failure.kind}-${failure.id}`,
      icon: XCircle,
      tone: "text-destructive",
      title: `${failure.kind === "agent" ? "Agent" : "Workflow"} run failed: ${failure.name}`,
      meta:
        [failure.errorMessage, failure.finishedAt && formatDateTime(failure.finishedAt)]
          .filter(Boolean)
          .join(" · ") || "No error message recorded",
      href: `${base}/${failure.kind === "agent" ? "agent-runs" : "workflow-runs"}/${failure.id}`,
    });
  }
  for (const project of projects
    .filter((p) => p.health === "off_track" || p.health === "at_risk")
    .slice(0, 4)) {
    rows.push({
      key: `project-${project.id}`,
      icon: AlertTriangle,
      tone: project.health === "off_track" ? "text-destructive" : "text-warning",
      title: `${project.name} is ${healthLabel(project.health).toLowerCase()}`,
      meta: project.clientName ?? project.code,
      href: `${base}/projects/${project.id}`,
    });
  }
  return (
    <Panel
      id="needs-attention"
      title="Needs attention"
      description={
        rows.length > 0 ? `${rows.length} ${rows.length === 1 ? "item" : "items"}` : undefined
      }
    >
      {rows.length === 0 ? (
        <p className="flex items-center justify-center gap-2 px-4 py-8 text-sm text-muted-foreground">
          <Check aria-hidden className="size-4 text-success" />
          Nothing needs you right now.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map(({ key, icon: Icon, tone, title, meta, href }) => (
            <li key={key}>
              <Link
                href={href}
                className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-muted/50"
              >
                <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", tone)} />
                <span className="grid min-w-0 gap-0.5">
                  <span className="truncate text-sm font-medium">{title}</span>
                  <span className="truncate text-xs text-muted-foreground">{meta}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** A compact table: name, client, status, health, last update. */
function ProjectTable({ base, projects }: { base: string; projects: Project[] }) {
  return (
    <div className="overflow-x-auto" role="region" aria-label="Projects" tabIndex={0}>
      <table className="w-full text-left text-[13px]">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className="px-4 py-2 font-medium">
              Project
            </th>
            <th scope="col" className="hidden px-4 py-2 font-medium sm:table-cell">
              Client
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Status
            </th>
            <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">
              Health
            </th>
            <th scope="col" className="hidden px-4 py-2 text-right font-medium lg:table-cell">
              Updated
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {projects.map((project) => (
            <tr key={project.id} className="group transition-colors hover:bg-muted/50">
              <td className="min-w-48 px-4 py-2.5">
                <Link
                  href={`${base}/projects/${project.id}`}
                  className="flex min-w-0 items-center gap-2 font-medium"
                >
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">
                    {project.code}
                  </span>
                  <span className="truncate group-hover:underline">{project.name}</span>
                </Link>
              </td>
              <td className="hidden max-w-40 truncate px-4 py-2.5 text-muted-foreground sm:table-cell">
                {project.clientName ?? "—"}
              </td>
              <td className="px-4 py-2.5">
                <StatusBadge tone={statusTone(project.status)}>{label(project.status)}</StatusBadge>
              </td>
              <td className="hidden px-4 py-2.5 md:table-cell">
                <StatusBadge tone={HEALTH_TONE[project.health]}>
                  {healthLabel(project.health)}
                </StatusBadge>
              </td>
              <td className="hidden px-4 py-2.5 text-right whitespace-nowrap text-muted-foreground tabular-nums lg:table-cell">
                {formatDate(project.updatedAt)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Shortcuts to the things people most often start from here. */
function QuickActions({ base }: { base: string }) {
  const actions = [
    { href: `${base}/ai`, label: "New AI conversation", icon: Sparkles },
    { href: `${base}/mcp`, label: "Connect an MCP server", icon: Plug },
    { href: `${base}/agents`, label: "Create an agent", icon: Bot },
    { href: `${base}/workflows`, label: "Build a workflow", icon: Workflow },
    { href: `${base}/knowledge`, label: "Add knowledge", icon: BookOpen },
  ];
  return (
    <Panel id="quick-actions" title="Quick actions">
      <ul className="grid p-1.5">
        {actions.map(({ href, label: name, icon: Icon }) => (
          <li key={href}>
            <Link
              href={href}
              className="flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Icon aria-hidden className="size-4" />
              {name}
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Active MCP connections and how their last health check went. */
function IntegrationHealth({ base, connections }: { base: string; connections: McpConnection[] }) {
  const order = { down: 0, degraded: 1, unknown: 2, healthy: 3 } as const;
  const sorted = [...connections].sort((a, b) => order[a.healthStatus] - order[b.healthStatus]);
  return (
    <Panel
      id="integration-health"
      title="Integration health"
      action={<PanelLink href={`${base}/mcp`}>MCP Manager</PanelLink>}
    >
      {sorted.length === 0 ? (
        <PanelEmpty>No active MCP connections.</PanelEmpty>
      ) : (
        <ul className="divide-y divide-border">
          {sorted.slice(0, 6).map((c) => (
            <li key={c.id}>
              <Link
                href={`${base}/mcp/${c.id}`}
                className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/50"
              >
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-[13px] font-medium">{c.name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {c.projectName} · {c.environmentName}
                    {c.lastLatencyMs !== null && ` · ${c.lastLatencyMs} ms`}
                  </span>
                </span>
                <StatusBadge tone={MCP_HEALTH_TONE[c.healthStatus]}>
                  {label(c.healthStatus)}
                </StatusBadge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Setup checklist (ZION-108): counts only, so every member sees the organisation's progress. */
function SetupPanel({ onboarding, base }: { onboarding: Onboarding; base: string }) {
  const percent = Math.round((onboarding.completed / Math.max(onboarding.total, 1)) * 100);
  return (
    <Panel
      id="setup"
      title="Get set up"
      description={`${onboarding.completed} of ${onboarding.total} done`}
      action={<PanelLink href="/docs/getting-started">Guide</PanelLink>}
    >
      <div className="grid gap-3 p-4">
        <div
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={0}
          aria-valuemax={onboarding.total}
          aria-valuenow={onboarding.completed}
          aria-valuetext={`${onboarding.completed} of ${onboarding.total} steps done`}
          className="h-1 overflow-hidden rounded-full bg-muted"
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
        </div>
        <ol className="grid gap-2">
          {onboarding.steps.map((step) => (
            <li key={step.key} className="flex items-center gap-2 text-[13px]">
              {step.done ? (
                <Check aria-hidden className="size-4 shrink-0 text-success" />
              ) : (
                <Circle aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              )}
              {step.done ? (
                <span className="text-muted-foreground line-through">{step.title}</span>
              ) : (
                <Link className="link" href={`${base}/${step.href}`}>
                  {step.title}
                </Link>
              )}
              <span className="sr-only">{step.done ? "(done)" : "(to do)"}</span>
            </li>
          ))}
        </ol>
      </div>
    </Panel>
  );
}
