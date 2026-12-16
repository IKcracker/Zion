import { isAdminRole } from "@zion/auth/permissions";
import { ENVIRONMENT_KINDS, PROJECT_HEALTH, PROJECT_STATUSES } from "@zion/validators";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Checkbox, Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  addProjectMember,
  createEnvironment,
  removeProjectMember,
  updateProject,
} from "@/app/actions";
import { saveProjectAiContext } from "@/app/ai-actions";
import { ActionForm } from "@/components/action-form";
import { EnvironmentCard } from "@/components/environment-card";
import { MemberAssignments } from "@/components/member-assignments";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { ProjectFields } from "@/components/project-fields";
import { getAiModels } from "@/lib/ai";
import { apiGet } from "@/lib/api";
import { getWorkspace, orNotFound } from "@/lib/data";
import { formatDate, HEALTH_TONE, healthLabel, label, statusTone } from "@/lib/format";
import type { AssignedMember, Environment, Member, ProjectDetail } from "@/lib/types";

export const metadata: Metadata = { title: "Project" };

type Props = PageProps<"/w/[orgSlug]/projects/[projectId]">;

export default function ProjectPage({ params }: Props) {
  return (
    <Suspense fallback={<ListSkeleton rows={8} />}>
      <ProjectView params={params} />
    </Suspense>
  );
}

async function ProjectView({ params }: Pick<Props, "params">) {
  const { orgSlug, projectId } = await params;
  const org = await getWorkspace(orgSlug);
  const project = await orNotFound(
    apiGet<ProjectDetail>(`/projects/${encodeURIComponent(projectId)}`),
  );
  const isAdmin = isAdminRole(org.role);
  const canAssign = ["owner", "admin", "manager"].includes(org.role);
  const [environments, assigned, members, models] = await Promise.all([
    apiGet<Environment[]>(`/projects/${project.id}/environments`),
    apiGet<AssignedMember[]>(`/projects/${project.id}/members`),
    apiGet<Member[]>(`/organisations/${org.id}/members`),
    project.viewerCanManage ? getAiModels(org.id) : Promise.resolve([]),
  ]);
  const envMembers = new Map(
    await Promise.all(
      environments
        .filter((env) => env.restricted && canAssign)
        .map(
          async (env) =>
            [env.id, await apiGet<AssignedMember[]>(`/environments/${env.id}/members`)] as const,
        ),
    ),
  );
  const base = `/w/${org.slug}`;

  return (
    <div className="grid gap-6">
      <PageHeader
        title={
          <>
            <span className="font-mono text-base text-muted-foreground">{project.code}</span>{" "}
            {project.name}
          </>
        }
        description={
          <>
            <Link href={`${base}/clients/${project.client.id}`} className="hover:underline">
              {project.client.name}
            </Link>
            {project.type && ` · ${project.type}`}
            {(project.startDate || project.targetDate) &&
              ` · ${project.startDate ? formatDate(project.startDate) : "No start date"} → ${
                project.targetDate ? formatDate(project.targetDate) : "no target date"
              }`}
          </>
        }
        actions={
          <div className="flex items-center gap-2">
            <Link
              className="mr-2 text-sm text-primary hover:underline"
              href={`${base}/projects/${project.id}/knowledge`}
            >
              Knowledge →
            </Link>
            <Link className="mr-2 text-sm text-primary hover:underline" href={`${base}/ai`}>
              AI workspace →
            </Link>
            <StatusBadge tone={statusTone(project.status)}>{label(project.status)}</StatusBadge>
            <StatusBadge tone={HEALTH_TONE[project.health]}>
              {healthLabel(project.health)}
            </StatusBadge>
          </div>
        }
      />

      {project.description && (
        <p className="max-w-3xl text-sm whitespace-pre-line text-muted-foreground">
          {project.description}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Environments</CardTitle>
          <CardDescription>
            Production is restricted and read-only by default. Restricted environments are visible
            only to owners, admins and assigned members.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {environments.length === 0 ? (
            <EmptyState title="No environments you can see" />
          ) : (
            <ul className="grid gap-2">
              {environments.map((env) => (
                <EnvironmentCard
                  key={env.id}
                  environment={env}
                  canManage={canAssign}
                  isAdmin={isAdmin}
                  envMembers={envMembers.get(env.id) ?? null}
                  orgMembers={members}
                />
              ))}
            </ul>
          )}
          {canAssign && (
            <Disclosure summary="Add environment">
              <ActionForm
                action={createEnvironment.bind(null, project.id)}
                submitLabel="Add environment"
                resetOnSuccess
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Name" htmlFor="env-name">
                    <Input id="env-name" name="name" required maxLength={60} />
                  </Field>
                  <Field label="Kind" htmlFor="env-kind">
                    <Select id="env-kind" name="kind" defaultValue="sandbox">
                      {ENVIRONMENT_KINDS.filter((kind) => isAdmin || kind !== "production").map(
                        (kind) => (
                          <option key={kind} value={kind}>
                            {label(kind)}
                          </option>
                        ),
                      )}
                    </Select>
                  </Field>
                  <Field label="Base URL" htmlFor="env-url">
                    <Input id="env-url" name="baseUrl" type="url" placeholder="https://" />
                  </Field>
                </div>
                <Field label="Description" htmlFor="env-desc">
                  <Textarea id="env-desc" name="description" maxLength={1000} />
                </Field>
                {isAdmin && (
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox name="restricted" /> Restricted (production is always restricted)
                  </label>
                )}
              </ActionForm>
            </Disclosure>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Project team</CardTitle>
        </CardHeader>
        <CardContent>
          <MemberAssignments
            assigned={assigned}
            candidates={members}
            canManage={canAssign}
            addAction={addProjectMember.bind(null, project.id)}
            removeAction={(userId) => removeProjectMember.bind(null, project.id, userId)}
            emptyText="Assigned developers, support staff and viewers can access this project."
          />
        </CardContent>
      </Card>

      {project.viewerCanManage && (
        <Card>
          <CardHeader>
            <CardTitle>AI context</CardTitle>
            <CardDescription>
              Given to the AI assistant in this project&apos;s conversations, after the
              organisation&apos;s instructions. Never sent to conversations in other projects.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm
              action={saveProjectAiContext.bind(null, project.id)}
              submitLabel="Save AI context"
            >
              <Field
                label="Default model"
                htmlFor="p-ai-model"
                hint="Pre-selected for new conversations in this project."
              >
                <Select
                  id="p-ai-model"
                  name="defaultAiModelId"
                  defaultValue={project.defaultAiModelId ?? ""}
                >
                  <option value="">Organisation default</option>
                  {models
                    .filter((m) => m.enabled)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.providerName} · {m.displayName}
                      </option>
                    ))}
                </Select>
              </Field>
              <Field
                label="Instructions"
                htmlFor="p-ai-instructions"
                hint="How the assistant should work on this project: conventions, tone, priorities."
              >
                <Textarea
                  id="p-ai-instructions"
                  name="aiInstructions"
                  rows={4}
                  maxLength={20_000}
                  defaultValue={project.aiInstructions}
                />
              </Field>
              <Field
                label="Business rules"
                htmlFor="p-ai-rules"
                hint="Facts and rules the assistant must respect, e.g. approval thresholds."
              >
                <Textarea
                  id="p-ai-rules"
                  name="businessRules"
                  rows={4}
                  maxLength={20_000}
                  defaultValue={project.businessRules}
                />
              </Field>
            </ActionForm>
          </CardContent>
        </Card>
      )}

      {project.viewerCanManage ? (
        <Card>
          <CardHeader>
            <CardTitle>Project settings</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm action={updateProject.bind(null, project.id)} submitLabel="Save project">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Status" htmlFor="p-status">
                  <Select id="p-status" name="status" defaultValue={project.status}>
                    {PROJECT_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {label(status)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Health" htmlFor="p-health">
                  <Select id="p-health" name="health" defaultValue={project.health}>
                    {PROJECT_HEALTH.map((health) => (
                      <option key={health} value={health}>
                        {label(health)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <ProjectFields members={members} project={project} />
              <Field
                label="Technology stack"
                htmlFor="p-stack"
                hint="Comma-separated, e.g. Next.js, Postgres."
              >
                <Input id="p-stack" name="techStack" defaultValue={project.techStack.join(", ")} />
              </Field>
            </ActionForm>
          </CardContent>
        </Card>
      ) : (
        <p className="text-xs text-muted-foreground">
          You have read access to this project. Managers and assigned developers can edit it.
        </p>
      )}
    </div>
  );
}
