import { Card, CardContent, CardHeader, CardTitle } from "@zion/ui/components/card";
import { StatusBadge } from "@zion/ui/components/status-badge";
import Link from "next/link";
import { formatDateTime, formatDuration, formatUsd, label, RUN_TONE } from "@/lib/format";
import type { AgentRun, AutomationSummary, WorkflowRun } from "@/lib/types";

export function AgentRunList({
  runs,
  orgSlug,
  empty = "No runs yet.",
}: {
  runs: AgentRun[];
  orgSlug: string;
  empty?: string;
}) {
  if (runs.length === 0) return <p className="px-5 pb-4 text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="divide-y divide-border">
      {runs.map((r) => (
        <Link
          key={r.id}
          href={`/w/${orgSlug}/agent-runs/${r.id}`}
          className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm hover:bg-muted/40"
        >
          <span className="min-w-0 flex-1 truncate">
            {r.agentName} <span className="text-muted-foreground">v{r.version}</span>
            {r.output?.summary && (
              <span className="text-muted-foreground"> — {r.output.summary}</span>
            )}
            {r.errorMessage && <span className="text-destructive"> — {r.errorMessage}</span>}
          </span>
          <span className="text-xs text-muted-foreground">
            {label(r.triggerKind)} · {r.runAsName ?? "—"} · {formatDateTime(r.createdAt)}
          </span>
          <StatusBadge tone={RUN_TONE[r.status]}>{label(r.status)}</StatusBadge>
        </Link>
      ))}
    </div>
  );
}

export function WorkflowRunList({ runs, orgSlug }: { runs: WorkflowRun[]; orgSlug: string }) {
  if (runs.length === 0)
    return <p className="px-5 pb-4 text-sm text-muted-foreground">No runs yet.</p>;
  return (
    <div className="divide-y divide-border">
      {runs.map((r) => (
        <Link
          key={r.id}
          href={`/w/${orgSlug}/workflow-runs/${r.id}`}
          className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm hover:bg-muted/40"
        >
          <span className="min-w-0 flex-1 truncate">
            {r.workflowName} <span className="text-muted-foreground">v{r.version}</span>
            {r.errorMessage && <span className="text-destructive"> — {r.errorMessage}</span>}
          </span>
          <span className="text-xs text-muted-foreground">
            {label(r.triggerKind)} · {r.runAsName ?? "—"} · {formatDateTime(r.createdAt)}
          </span>
          <StatusBadge tone={RUN_TONE[r.status]}>{label(r.status)}</StatusBadge>
        </Link>
      ))}
    </div>
  );
}

/** Seven-day automation health for the organisation (ZION-099). */
export function AutomationSummaryCard({
  summary,
  orgSlug,
}: {
  summary: AutomationSummary;
  orgSlug: string;
}) {
  const agentTotal = summary.agentRuns.reduce((n, r) => n + r.count, 0);
  const agentFailed = summary.agentRuns
    .filter((r) => r.status === "failed" || r.status === "timed_out")
    .reduce((n, r) => n + r.count, 0);
  const cost = summary.agentRuns.reduce((n, r) => n + r.costUsd, 0);
  const completed = summary.agentRuns.find((r) => r.status === "completed");
  const wfTotal = summary.workflowRuns.reduce((n, r) => n + r.count, 0);
  const wfFailed = summary.workflowRuns.find((r) => r.status === "failed")?.count ?? 0;
  const tiles = [
    {
      label: "Agent runs (7 days)",
      value: String(agentTotal),
      sub: `${agentFailed} failed or timed out`,
    },
    {
      label: "Agent cost (7 days)",
      value: formatUsd(cost),
      sub: completed ? `avg ${formatDuration(Math.round(completed.avgMs))} per completed run` : "—",
    },
    { label: "Workflow runs (7 days)", value: String(wfTotal), sub: `${wfFailed} failed` },
    {
      label: "Waiting for approval",
      value: String(summary.pendingApprovals.tools + summary.pendingApprovals.workflow),
      sub: `${summary.pendingApprovals.tools} tool calls · ${summary.pendingApprovals.workflow} workflow steps`,
    },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Automation health</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {tiles.map((t) => (
            <div key={t.label} className="rounded-lg border border-border p-3">
              <p className="text-xs text-muted-foreground">{t.label}</p>
              <p className="text-2xl font-semibold tabular-nums">{t.value}</p>
              <p className="text-xs text-muted-foreground">{t.sub}</p>
            </div>
          ))}
        </div>
        {summary.failures.length > 0 && (
          <div className="grid gap-1 text-sm">
            <p className="font-medium">Recent failures</p>
            {summary.failures.map((f) => (
              <Link
                key={f.id}
                href={`/w/${orgSlug}/${f.kind === "agent" ? "agent-runs" : "workflow-runs"}/${f.id}`}
                className="truncate text-muted-foreground hover:text-foreground hover:underline"
              >
                {f.name}: {f.errorMessage ?? "failed"} · {formatDateTime(f.finishedAt)}
              </Link>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
