import { can } from "@zion/auth/permissions";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createCollection } from "@/app/knowledge-actions";
import { ActionForm } from "@/components/action-form";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { ScopeNotice } from "@/components/scope-notice";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { formatDateTime, SCOPE_LABEL } from "@/lib/format";
import { getScope } from "@/lib/scope";
import type { Client, KnowledgeCollection } from "@/lib/types";

export const metadata: Metadata = { title: "Knowledge base" };

type Props = PageProps<"/w/[orgSlug]/knowledge">;

export default function KnowledgePage({ params }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Knowledge base"
        description="Documents the assistant can cite. Shared collections reach every project; client and project collections reach only the people who can open that client or project."
      />
      <Suspense fallback={<ListSkeleton />}>
        <Collections params={params} />
      </Suspense>
    </div>
  );
}

async function Collections({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const mayManageProjects = can(org.role, "projects.manage", { assigned: true });
  const [{ collections: all, canCreateShared }, clients, scope] = await Promise.all([
    apiGet<{ collections: KnowledgeCollection[]; canCreateShared: boolean }>(
      `/knowledge/collections${qs({ organisationId: org.id })}`,
    ),
    can(org.role, "clients.create")
      ? apiGet<Client[]>(`/clients${qs({ organisationId: org.id })}`)
      : [],
    getScope(org.id),
  ]);
  const projects = mayManageProjects ? scope.projects : [];
  // With a header project (D-075): what that project's assistant can cite, which is the shared
  // collections, its client's and its own. Environments do not apply to knowledge.
  const working = scope.project;
  const collections = working
    ? all.filter(
        (c) =>
          c.scope === "organisation" ||
          (c.scope === "client" && c.clientId === working.clientId) ||
          (c.scope === "project" && c.projectId === working.id),
      )
    : all;
  const newTarget = projects.some((p) => p.id === working?.id) ? `project:${working!.id}` : "";
  const groups = (["organisation", "client", "project"] as const)
    .map((scope) => ({ scope, items: collections.filter((c) => c.scope === scope) }))
    .filter((g) => g.items.length > 0);
  const canCreate = canCreateShared || clients.length > 0 || projects.length > 0;

  return (
    <div className="grid gap-6">
      {canCreate && (
        <Disclosure summary="New collection">
          <ActionForm
            action={createCollection.bind(null, org.id, org.slug)}
            submitLabel="Create collection"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Belongs to" htmlFor="kc-target">
                <Select id="kc-target" name="target" required defaultValue={newTarget}>
                  <option value="" disabled>
                    Choose…
                  </option>
                  {canCreateShared && (
                    <option value="organisation:">Whole organisation (shared)</option>
                  )}
                  {clients.length > 0 && (
                    <optgroup label="Client">
                      {clients.map((c) => (
                        <option key={c.id} value={`client:${c.id}`}>
                          {c.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {projects.length > 0 && (
                    <optgroup label="Project">
                      {projects.map((p) => (
                        <option key={p.id} value={`project:${p.id}`}>
                          {p.code} · {p.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </Select>
              </Field>
              <Field label="Name" htmlFor="kc-name">
                <Input
                  id="kc-name"
                  name="name"
                  required
                  maxLength={120}
                  placeholder="Architecture docs"
                />
              </Field>
              <Field label="Description (optional)" htmlFor="kc-desc" className="sm:col-span-2">
                <Textarea id="kc-desc" name="description" rows={2} maxLength={2000} />
              </Field>
            </div>
          </ActionForm>
        </Disclosure>
      )}

      <ScopeNotice
        scope={scope}
        organisationId={org.id}
        shown={collections.length}
        total={all.length}
        noun="collections"
        relation="available to"
        environments="ignored"
      />

      {groups.length === 0 ? (
        <EmptyState
          title={working ? `No knowledge available to ${working.name}` : "No knowledge yet"}
          description="Create a collection, then upload PDFs, Word documents, Markdown or text, or write articles."
        />
      ) : (
        groups.map((group) => (
          <Card key={group.scope}>
            <CardHeader>
              <CardTitle>
                {group.scope === "organisation"
                  ? "Shared"
                  : `${SCOPE_LABEL[group.scope]} collections`}
              </CardTitle>
              {group.scope === "organisation" && (
                <CardDescription>Available to every project in {org.name}.</CardDescription>
              )}
            </CardHeader>
            <CardContent className="divide-y divide-border p-0">
              {group.items.map((c) => (
                <Link
                  key={c.id}
                  href={`/w/${org.slug}/knowledge/${c.id}`}
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-muted/50"
                >
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate text-sm font-medium">{c.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {c.clientName ?? c.projectName ?? "All projects"} · {c.documentCount} document
                      {c.documentCount === 1 ? "" : "s"}
                    </span>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    Updated {formatDateTime(c.updatedAt)}
                  </span>
                </Link>
              ))}
            </CardContent>
          </Card>
        ))
      )}
    </div>
  );
}
