import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createWorkflow } from "@/app/automation-actions";
import { ActionForm } from "@/components/action-form";
import { WorkflowRunList } from "@/components/automation";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { ScopeNotice } from "@/components/scope-notice";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { AUTOMATION_STATUS_TONE, formatDateTime, label, RUN_TONE } from "@/lib/format";
import { getScope } from "@/lib/scope";
import { inScope } from "@/lib/scope-shared";
import type { Agent, Workflow, WorkflowRun } from "@/lib/types";

export const metadata: Metadata = { title: "Workflows" };

type Props = PageProps<"/w/[orgSlug]/workflows">;

export default function WorkflowsPage({ params }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Workflows"
        description="Chain agents, investigations, tools, conditions and human approvals. Ticket changes always wait for an approval; runs can be retried without repeating completed steps."
      />
      <Suspense fallback={<ListSkeleton />}>
        <Workflows params={params} />
      </Suspense>
    </div>
  );
}

async function Workflows({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const [allWorkflows, scope, agents, runs] = await Promise.all([
    apiGet<Workflow[]>(`/organisations/${org.id}/workflows`),
    getScope(org.id),
    apiGet<Agent[]>(`/organisations/${org.id}/agents`),
    apiGet<WorkflowRun[]>(`/workflow-runs${qs({ organisationId: org.id, limit: "20" })}`),
  ]);
  const { projects } = scope;
  const workflows = allWorkflows.filter((w) => inScope(scope, w));
  const published = agents.filter((a) => a.currentVersion > 0 && a.status !== "archived");
  return (
    <div className="grid gap-6">
      <ScopeNotice
        scope={scope}
        organisationId={org.id}
        shown={workflows.length}
        total={allWorkflows.length}
        noun="workflows"
      />
      {projects.length > 0 && (
        <Disclosure summary="New workflow">
          <ActionForm action={createWorkflow.bind(null, orgSlug)} submitLabel="Create workflow">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Name" htmlFor="name">
                <Input
                  id="name"
                  name="name"
                  required
                  maxLength={120}
                  placeholder="Support triage"
                />
              </Field>
              <Field label="Project" htmlFor="projectId">
                <Select
                  id="projectId"
                  name="projectId"
                  required
                  defaultValue={scope.projectId ?? undefined}
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} · {p.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label="Start from the support example"
                htmlFor="exampleAgentId"
                hint="New ticket → agent investigates → enough evidence? → approval → update ticket, otherwise ask for information. The agent must belong to the chosen project."
              >
                <Select id="exampleAgentId" name="exampleAgentId" defaultValue="">
                  <option value="">Blank (manual trigger)</option>
                  {published.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.projectCode})
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Description" htmlFor="description">
              <Textarea id="description" name="description" rows={2} maxLength={2000} />
            </Field>
          </ActionForm>
        </Disclosure>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Workflows</CardTitle>
          <CardDescription>
            Edit the draft visually; publish to create an immutable version.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {workflows.length === 0 ? (
            <div className="px-5 pb-5">
              <EmptyState
                title="No workflows yet"
                description="Start from the support triage example."
              />
            </div>
          ) : (
            <div className="divide-y divide-border">
              {workflows.map((w) => (
                <Link
                  key={w.id}
                  href={`/w/${orgSlug}/workflows/${w.id}`}
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm hover:bg-muted/40"
                >
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{w.name}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {w.projectCode} ·{" "}
                      {w.currentVersion ? `v${w.currentVersion}` : "unpublished"} ·{" "}
                      {w.triggerSummary ? label(w.triggerSummary.replace(":", " · ")) : "Manual"}
                    </span>
                  </span>
                  {w.lastRunStatus && (
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      last run {formatDateTime(w.lastRunAt)}
                      <StatusBadge tone={RUN_TONE[w.lastRunStatus]}>
                        {label(w.lastRunStatus)}
                      </StatusBadge>
                    </span>
                  )}
                  <StatusBadge tone={AUTOMATION_STATUS_TONE[w.status]}>
                    {label(w.status)}
                  </StatusBadge>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Recent runs</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <WorkflowRunList runs={runs} orgSlug={orgSlug} />
        </CardContent>
      </Card>
    </div>
  );
}
