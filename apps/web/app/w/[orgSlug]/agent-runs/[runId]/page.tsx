import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Alert } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { cancelAgentRun } from "@/app/automation-actions";
import { ActionForm } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { ListSkeleton, PageHeader } from "@/components/page";
import { apiGet } from "@/lib/api";
import { orNotFound } from "@/lib/data";
import {
  ACTIVE_RUN,
  formatDateTime,
  formatDuration,
  formatJson,
  formatTokens,
  formatUsd,
  label,
  RUN_TONE,
} from "@/lib/format";
import type { AgentRunDetail } from "@/lib/types";

export const metadata: Metadata = { title: "Agent run" };

type Props = PageProps<"/w/[orgSlug]/agent-runs/[runId]">;

export default function AgentRunPage({ params }: Props) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <RunView params={params} />
    </Suspense>
  );
}

const STEP_LABEL: Record<string, string> = {
  model: "Model",
  tool: "Tool",
  knowledge: "Knowledge",
  approval: "Approval",
  result: "Result",
  error: "Error",
  note: "Note",
};

async function RunView({ params }: Pick<Props, "params">) {
  const { orgSlug, runId } = await params;
  const { run, steps, approval, permissions } = await orNotFound(
    apiGet<AgentRunDetail>(`/agent-runs/${encodeURIComponent(runId)}`),
  );
  const stats = [
    ["Model rounds", String(run.iterations)],
    ["Tool calls", String(run.toolCalls)],
    ["Tokens", formatTokens(run.inputTokens + run.outputTokens)],
    ["Cost", formatUsd(run.costUsd)],
    ["Active time", formatDuration(run.elapsedMs)],
  ];
  return (
    <div className="grid gap-6">
      <AutoRefresh active={ACTIVE_RUN.includes(run.status)} />
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {run.agentName} <span className="text-muted-foreground">v{run.version}</span>
            <StatusBadge tone={RUN_TONE[run.status]}>{label(run.status)}</StatusBadge>
          </span>
        }
        description={`${label(run.triggerKind)} run in ${run.projectName}, acting as ${run.runAsName ?? "—"} · ${formatDateTime(run.createdAt)}`}
        actions={
          <div className="flex items-center gap-3">
            {run.workflowRunId && (
              <Link
                className="text-sm text-primary hover:underline"
                href={`/w/${orgSlug}/workflow-runs/${run.workflowRunId}`}
              >
                Workflow run
              </Link>
            )}
            <Link
              className="text-sm text-primary hover:underline"
              href={`/w/${orgSlug}/agents/${run.agentId}`}
            >
              Agent
            </Link>
            {permissions.canCancel && (
              <ActionForm
                action={cancelAgentRun.bind(null, run.id)}
                submitLabel="Cancel run"
                variant="outline"
                confirm="Cancel this run? Pending approvals are withdrawn."
                inline
              />
            )}
          </div>
        }
      />

      {approval && approval.status === "pending" && (
        <Alert tone="info">
          Waiting for approval: {approval.actionSummary} ({label(approval.riskLevel)} risk), expires{" "}
          {formatDateTime(approval.expiresAt)}.{" "}
          <Link className="underline" href={`/w/${orgSlug}/approvals`}>
            Open approvals
          </Link>
          . The person the agent acts as cannot approve it.
        </Alert>
      )}
      {run.errorMessage && (
        <Alert>
          {run.errorCode ? `${label(run.errorCode)}: ` : ""}
          {run.errorMessage}
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map(([k, v]) => (
          <div key={k} className="rounded-lg border border-border p-3">
            <p className="text-xs text-muted-foreground">{k}</p>
            <p className="text-lg font-semibold tabular-nums">{v}</p>
          </div>
        ))}
      </div>

      {run.output && (
        <Card>
          <CardHeader>
            <CardTitle>Result</CardTitle>
            <CardDescription>Outcome: {label(run.output.outcome)}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            <p>{run.output.summary}</p>
            {run.output.details && (
              <p className="whitespace-pre-wrap text-muted-foreground">{run.output.details}</p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Input</CardTitle>
          {!run.inputTrusted && (
            <CardDescription>
              From an event, schedule or workflow: given to the agent as untrusted data.
            </CardDescription>
          )}
        </CardHeader>
        <CardContent>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-xs">
            {run.input || "(none)"}
          </pre>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Timeline</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="grid gap-3">
            {steps.map((s) => (
              <li key={s.id} className="grid gap-1 border-l-2 border-border pl-4">
                <p className="text-sm">
                  <span className="text-xs uppercase tracking-wide text-muted-foreground">
                    {STEP_LABEL[s.kind] ?? s.kind}
                  </span>{" "}
                  {s.title}
                </p>
                <p className="text-xs text-muted-foreground">{formatDateTime(s.createdAt)}</p>
                {Object.keys(s.detail).length > 0 && (
                  <details>
                    <summary className="cursor-pointer text-xs text-primary">Details</summary>
                    <pre className="mt-1 max-h-64 overflow-auto rounded-md bg-muted/40 p-2 text-xs">
                      {formatJson(s.detail)}
                    </pre>
                  </details>
                )}
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
