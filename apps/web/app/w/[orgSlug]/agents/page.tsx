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
import { createAgent } from "@/app/automation-actions";
import { ActionForm } from "@/components/action-form";
import { AutomationSummaryCard } from "@/components/automation";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { ScopeNotice } from "@/components/scope-notice";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { AUTOMATION_STATUS_TONE, formatDateTime, label, RUN_TONE } from "@/lib/format";
import { getScope } from "@/lib/scope";
import { inScope } from "@/lib/scope-shared";
import type { Agent, AgentTemplate, AutomationSummary } from "@/lib/types";

export const metadata: Metadata = { title: "AI agents" };

type Props = PageProps<"/w/[orgSlug]/agents">;

export default function AgentsPage({ params }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="AI agents"
        description="AI agents act as the person who published them, with only the tools and knowledge you grant, inside fixed limits. Changes that need approval wait for someone else."
        actions={
          <Suspense fallback={null}>
            <RunsLink params={params} />
          </Suspense>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <Agents params={params} />
      </Suspense>
    </div>
  );
}

async function RunsLink({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  return (
    <Link className="text-sm link" href={`/w/${orgSlug}/agent-runs`}>
      All agent runs →
    </Link>
  );
}

async function Agents({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const [allAgents, templates, scope, summary] = await Promise.all([
    apiGet<Agent[]>(`/organisations/${org.id}/agents`),
    apiGet<AgentTemplate[]>(`/agent-templates${qs({ organisationId: org.id })}`),
    getScope(org.id),
    apiGet<AutomationSummary>(`/organisations/${org.id}/automation/summary`),
  ]);
  const { projects } = scope;
  const agents = allAgents.filter((a) => inScope(scope, a));
  return (
    <div className="grid gap-6">
      <AutomationSummaryCard summary={summary} orgSlug={orgSlug} />
      <ScopeNotice
        scope={scope}
        organisationId={org.id}
        shown={agents.length}
        total={allAgents.length}
        noun="agents"
      />
      {projects.length > 0 && (
        <Disclosure summary="New agent">
          <ActionForm action={createAgent.bind(null, orgSlug)} submitLabel="Create agent">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Name" htmlFor="name">
                <Input
                  id="name"
                  name="name"
                  required
                  maxLength={120}
                  placeholder="Support triage agent"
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
                label="Start from a template"
                htmlFor="templateId"
                hint="Templates provide instructions and limits; tools and knowledge are chosen per agent."
              >
                <Select id="templateId" name="templateId" defaultValue="">
                  <option value="">Blank agent</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                      {t.organisationId ? " (organisation)" : ""}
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
          <CardTitle>Agents</CardTitle>
          <CardDescription>
            Drafts never run; publishing creates an immutable version.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {agents.length === 0 ? (
            <div className="px-5 pb-5">
              <EmptyState
                title="No agents yet"
                description="Create one from a template such as Support, QA or Code review."
              />
            </div>
          ) : (
            <div className="divide-y divide-border">
              {agents.map((a) => (
                <Link
                  key={a.id}
                  href={`/w/${orgSlug}/agents/${a.id}`}
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm hover:bg-muted/40"
                >
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{a.name}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {a.projectCode} ·{" "}
                      {a.currentVersion ? `v${a.currentVersion}` : "unpublished"} ·{" "}
                      {label(a.trigger.kind)}
                    </span>
                  </span>
                  {a.lastRunStatus && (
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      last run {formatDateTime(a.lastRunAt)}
                      <StatusBadge tone={RUN_TONE[a.lastRunStatus]}>
                        {label(a.lastRunStatus)}
                      </StatusBadge>
                    </span>
                  )}
                  <StatusBadge tone={AUTOMATION_STATUS_TONE[a.status]}>
                    {label(a.status)}
                  </StatusBadge>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Templates</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {templates.map((t) => (
            <div key={t.id} className="rounded-md border border-border p-3">
              <p className="font-medium">{t.name}</p>
              <p className="text-xs text-muted-foreground">{t.responsibility || t.description}</p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
