import { can } from "@zion/auth/permissions";
import { CLIENT_STATUSES } from "@zion/validators";
import { Card, CardContent, CardHeader, CardTitle } from "@zion/ui/components/card";
import { Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { addClientMember, createProject, removeClientMember, updateClient } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { MemberAssignments } from "@/components/member-assignments";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { ProjectFields } from "@/components/project-fields";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace, orNotFound } from "@/lib/data";
import { HEALTH_TONE, healthLabel, label, statusTone } from "@/lib/format";
import type { AssignedMember, Client, Member, Project } from "@/lib/types";

export const metadata: Metadata = { title: "Client" };

type Props = PageProps<"/w/[orgSlug]/clients/[clientId]">;

export default function ClientPage({ params }: Props) {
  return (
    <Suspense fallback={<ListSkeleton rows={6} />}>
      <ClientDetail params={params} />
    </Suspense>
  );
}

async function ClientDetail({ params }: Pick<Props, "params">) {
  const { orgSlug, clientId } = await params;
  const org = await getWorkspace(orgSlug);
  const client = await orNotFound(apiGet<Client>(`/clients/${encodeURIComponent(clientId)}`));
  const [projects, assigned, members] = await Promise.all([
    apiGet<Project[]>(`/projects${qs({ organisationId: org.id, clientId: client.id })}`),
    apiGet<AssignedMember[]>(`/clients/${client.id}/members`),
    apiGet<Member[]>(`/organisations/${org.id}/members`),
  ]);
  const canEdit = can(org.role, "clients.create");
  const canCreateProject = ["owner", "admin", "manager"].includes(org.role);
  const base = `/w/${org.slug}`;

  return (
    <div className="grid gap-6">
      <PageHeader
        title={client.name}
        description={
          <>
            <Link href={`${base}/clients`} className="hover:underline">
              Clients
            </Link>{" "}
            / {client.slug}
          </>
        }
        actions={<StatusBadge tone={statusTone(client.status)}>{label(client.status)}</StatusBadge>}
      />

      <Card>
        <CardHeader>
          <CardTitle>Projects</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          {projects.length === 0 ? (
            <EmptyState title="No projects for this client yet" />
          ) : (
            <ul className="divide-y divide-border">
              {projects.map((project) => (
                <li key={project.id}>
                  <Link
                    href={`${base}/projects/${project.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 hover:underline"
                  >
                    <span className="text-sm font-medium">
                      <span className="font-mono text-xs text-muted-foreground">
                        {project.code}
                      </span>{" "}
                      {project.name}
                    </span>
                    <span className="flex gap-2">
                      <StatusBadge tone={statusTone(project.status)}>
                        {label(project.status)}
                      </StatusBadge>
                      <StatusBadge tone={HEALTH_TONE[project.health]}>
                        {healthLabel(project.health)}
                      </StatusBadge>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {canCreateProject && client.status !== "archived" && (
            <Disclosure summary="New project">
              <ActionForm
                action={createProject.bind(null, org.id, org.slug)}
                submitLabel="Create project"
                pendingLabel="Creating…"
              >
                <input type="hidden" name="clientId" value={client.id} />
                <ProjectFields members={members} withCode />
              </ActionForm>
            </Disclosure>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Client team</CardTitle>
        </CardHeader>
        <CardContent>
          <MemberAssignments
            assigned={assigned}
            candidates={members}
            canManage={canEdit}
            addAction={addClientMember.bind(null, client.id)}
            removeAction={(userId) => removeClientMember.bind(null, client.id, userId)}
            emptyText="Assigned members can access this client and all of its projects."
          />
        </CardContent>
      </Card>

      {canEdit && (
        <Card>
          <CardHeader>
            <CardTitle>Client details</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm action={updateClient.bind(null, client.id)} submitLabel="Save client">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Name" htmlFor="name">
                  <Input
                    id="name"
                    name="name"
                    defaultValue={client.name}
                    required
                    maxLength={120}
                  />
                </Field>
                <Field
                  label="Status"
                  htmlFor="status"
                  hint="Archiving keeps history but hides the client from daily work."
                >
                  <Select id="status" name="status" defaultValue={client.status}>
                    {CLIENT_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {label(status)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Industry" htmlFor="industry">
                  <Input
                    id="industry"
                    name="industry"
                    defaultValue={client.industry}
                    maxLength={100}
                  />
                </Field>
                <Field label="Website" htmlFor="website">
                  <Input
                    id="website"
                    name="website"
                    type="url"
                    defaultValue={client.website ?? ""}
                  />
                </Field>
                <Field label="Primary contact" htmlFor="primaryContact">
                  <Input
                    id="primaryContact"
                    name="primaryContact"
                    defaultValue={client.primaryContact ?? ""}
                    maxLength={120}
                  />
                </Field>
                <Field label="Contact email" htmlFor="contactEmail">
                  <Input
                    id="contactEmail"
                    name="contactEmail"
                    type="email"
                    defaultValue={client.contactEmail ?? ""}
                  />
                </Field>
                <Field label="Account manager" htmlFor="accountManagerId">
                  <Select
                    id="accountManagerId"
                    name="accountManagerId"
                    defaultValue={client.accountManagerId ?? ""}
                  >
                    <option value="">None</option>
                    {members.map((member) => (
                      <option key={member.userId} value={member.userId}>
                        {member.fullName || member.email}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Slug" htmlFor="slug">
                  <Input id="slug" name="slug" defaultValue={client.slug} required />
                </Field>
              </div>
              <Field label="Description" htmlFor="description">
                <Textarea
                  id="description"
                  name="description"
                  defaultValue={client.description}
                  maxLength={2000}
                />
              </Field>
            </ActionForm>
          </CardContent>
        </Card>
      )}
      {!canEdit && (
        <p className="text-xs text-muted-foreground">
          Only owners, admins and project managers can edit client details.
        </p>
      )}
    </div>
  );
}
