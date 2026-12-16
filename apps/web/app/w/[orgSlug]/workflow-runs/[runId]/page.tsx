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
import { cancelWorkflowRun, retryWorkflowRun } from "@/app/automation-actions";
import { ActionForm } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { ListSkeleton, PageHeader } from "@/components/page";
import { WorkflowApprovalCard } from "@/components/workflow-approval";
import { apiGet } from "@/lib/api";
import { orNotFound } from "@/lib/data";
import { ACTIVE_RUN, formatDateTime, formatJson, label, RUN_TONE, STEP_TONE } from "@/lib/format";
import type { WorkflowRunDetail } from "@/lib/types";

export const metadata: Metadata = { title: "Workflow run" };

type Props = PageProps<"/w/[orgSlug]/workflow-runs/[runId]">;

export default function WorkflowRunPage({ params }: Props) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <RunView params={params} />
    </Suspense>
  );
}

async function RunView({ params }: Pick<Props, "params">) {
  const { orgSlug, runId } = await params;
  const { run, steps, approvals, permissions } = await orNotFound(
    apiGet<WorkflowRunDetail>(`/workflow-runs/${encodeURIComponent(runId)}`),
  );
  const nodes = run.definition.nodes;
  const byNode = new Map(steps.map((s) => [s.nodeId, s]));
  const ordered = [
    ...nodes
      .filter((n) => byNode.has(n.id))
      .sort((a, b) => byNode.get(a.id)!.startedAt.localeCompare(byNode.get(b.id)!.startedAt)),
    ...nodes.filter((n) => !byNode.has(n.id)),
  ];

  return (
    <div className="grid gap-6">
      <AutoRefresh active={ACTIVE_RUN.includes(run.status)} />
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {run.workflowName} <span className="text-muted-foreground">v{run.version}</span>
            <StatusBadge tone={RUN_TONE[run.status]}>{label(run.status)}</StatusBadge>
          </span>
        }
        description={`${label(run.triggerKind)} run in ${run.projectName}, acting as ${run.runAsName ?? "—"} · ${formatDateTime(run.createdAt)}`}
        actions={
          <div className="flex items-center gap-3">
            <Link
              className="text-sm text-primary hover:underline"
              href={`/w/${orgSlug}/workflows/${run.workflowId}`}
            >
              Workflow
            </Link>
            {permissions.canRetry && (
              <ActionForm
                action={retryWorkflowRun.bind(null, run.id)}
                submitLabel="Retry failed steps"
                inline
              />
            )}
            {permissions.canCancel && (
              <ActionForm
                action={cancelWorkflowRun.bind(null, run.id)}
                submitLabel="Cancel run"
                variant="outline"
                confirm="Cancel this run? Pending approvals and child runs are withdrawn."
                inline
              />
            )}
          </div>
        }
      />
      {run.errorMessage && <Alert>{run.errorMessage}</Alert>}

      {approvals.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Approvals</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-3">
              {approvals.map((a) => (
                <WorkflowApprovalCard key={a.id} approval={a} orgSlug={orgSlug} />
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Steps</CardTitle>
          <CardDescription>
            Each step is recorded before it acts and keyed by run, step and attempt, so a retry or a
            restarted worker never repeats an external call.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="grid gap-3">
            {ordered.map((node) => {
              const step = byNode.get(node.id);
              return (
                <li key={node.id} className="grid gap-1 border-l-2 border-border pl-4">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium">{node.label || node.id}</span>
                    <span className="text-xs text-muted-foreground">{label(node.type)}</span>
                    <StatusBadge tone={step ? STEP_TONE[step.status] : "neutral"}>
                      {step ? label(step.status) : "Not reached"}
                    </StatusBadge>
                    {step && step.attempt > 1 && (
                      <span className="text-xs text-muted-foreground">attempt {step.attempt}</span>
                    )}
                  </div>
                  {step && (
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(step.startedAt)}
                      {step.finishedAt && ` → ${formatDateTime(step.finishedAt)}`}
                      {step.resumeAt &&
                        step.status === "waiting" &&
                        ` · resumes ${formatDateTime(step.resumeAt)}`}
                      {step.agentRunId && (
                        <>
                          {" · "}
                          <Link
                            className="text-primary hover:underline"
                            href={`/w/${orgSlug}/agent-runs/${step.agentRunId}`}
                          >
                            Agent run
                          </Link>
                        </>
                      )}
                      {step.investigationId && (
                        <>
                          {" · "}
                          <Link
                            className="text-primary hover:underline"
                            href={`/w/${orgSlug}/investigations/${step.investigationId}`}
                          >
                            Investigation
                          </Link>
                        </>
                      )}
                      {step.approvalRequestId && step.status === "awaiting_approval" && (
                        <>
                          {" · "}
                          <Link
                            className="text-primary hover:underline"
                            href={`/w/${orgSlug}/approvals`}
                          >
                            Tool approval
                          </Link>
                        </>
                      )}
                    </p>
                  )}
                  {step?.errorMessage && (
                    <p className="text-xs text-destructive">{step.errorMessage}</p>
                  )}
                  {step?.output && Object.keys(step.output).length > 0 && (
                    <details>
                      <summary className="cursor-pointer text-xs text-primary">Output</summary>
                      <pre className="mt-1 max-h-64 overflow-auto rounded-md bg-muted/40 p-2 text-xs">
                        {formatJson(step.output)}
                      </pre>
                    </details>
                  )}
                </li>
              );
            })}
          </ol>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Input</CardTitle>
          <CardDescription>Trigger data; agents receive it as untrusted data.</CardDescription>
        </CardHeader>
        <CardContent>
          <pre className="max-h-64 overflow-auto rounded-md bg-muted/40 p-3 text-xs">
            {formatJson(run.input)}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}
