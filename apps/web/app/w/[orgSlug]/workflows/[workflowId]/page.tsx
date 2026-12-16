import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input, Textarea } from "@zion/ui/components/form";
import { Alert } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  deleteWorkflow,
  publishWorkflow,
  runWorkflowAction,
  setWorkflowStatus,
  updateWorkflowDetails,
} from "@/app/automation-actions";
import { ActionForm } from "@/components/action-form";
import { WorkflowRunList } from "@/components/automation";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { WorkflowEditor } from "@/components/workflow-editor";
import { apiGet } from "@/lib/api";
import { orNotFound } from "@/lib/data";
import { AUTOMATION_STATUS_TONE, formatDateTime, label } from "@/lib/format";
import type { WorkflowDetail } from "@/lib/types";

export const metadata: Metadata = { title: "Workflow" };

type Props = PageProps<"/w/[orgSlug]/workflows/[workflowId]">;

export default function WorkflowPage({ params }: Props) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <WorkflowView params={params} />
    </Suspense>
  );
}

async function WorkflowView({ params }: Pick<Props, "params">) {
  const { orgSlug, workflowId } = await params;
  const detail = await orNotFound(
    apiGet<WorkflowDetail>(`/workflows/${encodeURIComponent(workflowId)}`),
  );
  const { workflow, permissions } = detail;
  const editable = permissions.canEdit && workflow.status !== "archived";
  const latest = detail.versions[0];

  return (
    <div className="grid gap-6">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {workflow.name}
            <StatusBadge tone={AUTOMATION_STATUS_TONE[workflow.status]}>
              {label(workflow.status)}
            </StatusBadge>
          </span>
        }
        description={
          <>
            {workflow.projectCode} · {workflow.projectName} ·{" "}
            {workflow.currentVersion
              ? `version ${workflow.currentVersion}, scheduled and event runs act as ${workflow.runAsName ?? "—"}`
              : "not published yet"}
          </>
        }
        actions={
          <Link className="text-sm text-primary hover:underline" href={`/w/${orgSlug}/workflows`}>
            ← Workflows
          </Link>
        }
      />

      {permissions.canEdit && (
        <div className="flex flex-wrap gap-2">
          {workflow.status !== "archived" && (
            <ActionForm
              action={publishWorkflow.bind(null, workflow.id)}
              submitLabel={workflow.currentVersion ? "Publish new version" : "Publish"}
              inline
            />
          )}
          {workflow.status === "active" && (
            <ActionForm
              action={setWorkflowStatus.bind(null, workflow.id, "paused")}
              submitLabel="Pause"
              variant="outline"
              inline
            />
          )}
          {workflow.status === "paused" && (
            <ActionForm
              action={setWorkflowStatus.bind(null, workflow.id, "active")}
              submitLabel="Resume"
              variant="outline"
              inline
            />
          )}
          {workflow.status !== "archived" ? (
            <ActionForm
              action={setWorkflowStatus.bind(null, workflow.id, "archived")}
              submitLabel="Archive"
              variant="outline"
              confirm="Archive this workflow? Its trigger stops."
              inline
            />
          ) : (
            <>
              <ActionForm
                action={setWorkflowStatus.bind(
                  null,
                  workflow.id,
                  workflow.currentVersion ? "paused" : "draft",
                )}
                submitLabel="Restore"
                variant="outline"
                inline
              />
              <ActionForm
                action={deleteWorkflow.bind(null, orgSlug, workflow.id)}
                submitLabel="Delete"
                variant="outline"
                confirm="Delete this workflow and its run history?"
                inline
              />
            </>
          )}
        </div>
      )}

      {detail.trigger && (
        <Alert tone="info">
          Published trigger: {label(detail.trigger.kind)}
          {detail.trigger.eventType && ` on ${detail.trigger.eventType}`}
          {detail.trigger.nextRunAt && ` · next run ${formatDateTime(detail.trigger.nextRunAt)}`}
          {detail.trigger.lastFiredAt &&
            ` · last fired ${formatDateTime(detail.trigger.lastFiredAt)}`}
          {workflow.status !== "active" && " · not firing while the workflow is not active"}
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Definition (draft)</CardTitle>
          <CardDescription>
            Steps run as the publisher under their current permissions. Tool steps go through the
            MCP policy engine; changes may pause for approval.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <WorkflowEditor
            workflowId={workflow.id}
            initial={workflow.definition}
            initialProblems={detail.problems}
            agents={detail.agents}
            tools={detail.tools}
            eventTypes={detail.eventTypes}
            canEdit={editable}
          />
        </CardContent>
      </Card>

      {permissions.canRun && (
        <Card>
          <CardHeader>
            <CardTitle>Run now</CardTitle>
            <CardDescription>
              Runs version {workflow.currentVersion} as you. Input fields are available as{" "}
              {"{{trigger.<field>}}"}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm
              action={runWorkflowAction.bind(null, orgSlug, workflow.id)}
              submitLabel="Run workflow"
            >
              <Field label="Input (JSON object)" htmlFor="input">
                <Textarea
                  id="input"
                  name="input"
                  rows={3}
                  className="font-mono text-xs"
                  placeholder='{"ticketId": "…"}'
                />
              </Field>
            </ActionForm>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Recent runs</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <WorkflowRunList runs={detail.runs} orgSlug={orgSlug} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Versions</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-1 text-sm">
          {detail.versions.length === 0 && (
            <p className="text-muted-foreground">Not published yet.</p>
          )}
          {detail.versions.map((v) => (
            <p key={v.id}>
              <span className="font-medium">v{v.version}</span>{" "}
              <span className="text-muted-foreground">
                · {formatDateTime(v.publishedAt)} by {v.publishedByName ?? "—"}
                {v === latest && workflow.currentVersion === v.version ? " · current" : ""}
              </span>
            </p>
          ))}
        </CardContent>
      </Card>

      {editable && (
        <Disclosure summary="Rename or describe">
          <ActionForm action={updateWorkflowDetails.bind(null, workflow.id)} submitLabel="Save">
            <Field label="Name" htmlFor="wf-name">
              <Input
                id="wf-name"
                name="name"
                required
                maxLength={120}
                defaultValue={workflow.name}
              />
            </Field>
            <Field label="Description" htmlFor="wf-description">
              <Textarea
                id="wf-description"
                name="description"
                rows={2}
                maxLength={2000}
                defaultValue={workflow.description}
              />
            </Field>
          </ActionForm>
        </Disclosure>
      )}
    </div>
  );
}
