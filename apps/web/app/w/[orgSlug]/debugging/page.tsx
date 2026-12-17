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
import { Button } from "@zion/ui/components/button";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createDebugInvestigation } from "@/app/support-actions";
import { ActionForm } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { ListSkeleton, PageHeader } from "@/components/page";
import { apiGet } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { formatDateTime, INVESTIGATION_TONE, label } from "@/lib/format";
import { getScope } from "@/lib/scope";
import type { Investigation } from "@/lib/types";

export const metadata: Metadata = { title: "Debugging Centre" };

type Props = PageProps<"/w/[orgSlug]/debugging">;

export default function DebuggingPage({ params, searchParams }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Debugging Centre"
        description="Paste an error, stack trace, code, payload or logs, or name a repository file. Zion investigates read-only and proposes changes for review."
      />
      <Suspense fallback={<ListSkeleton />}>
        <Debugging params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const INPUTS = [
  { name: "error", label: "Error message", rows: 3 },
  { name: "stackTrace", label: "Stack trace", rows: 6 },
  { name: "code", label: "Code", rows: 6 },
  { name: "payload", label: "Request or payload", rows: 4 },
  { name: "logs", label: "Logs", rows: 6 },
] as const;

async function Debugging({ params, searchParams }: Props) {
  const { orgSlug } = await params;
  const requested = (await searchParams).project;
  const org = await getWorkspace(orgSlug);
  const scope = await getScope(org.id);
  const { projects } = scope;
  if (projects.length === 0) {
    return (
      <EmptyState
        title="No projects"
        description="Investigations run inside a project you can access."
      />
    );
  }
  // A project in the address wins; otherwise the header's project (D-075), then the first.
  const project =
    projects.find((p) => p.id === requested) ??
    projects.find((p) => p.id === scope.projectId) ??
    projects[0]!;
  const environments = scope.environments.filter((e) => e.projectId === project.id);
  const investigations = await apiGet<Investigation[]>(`/projects/${project.id}/investigations`);
  const defaultEnvironment = scope.projectId === project.id ? (scope.environmentId ?? "") : "";

  return (
    <div className="grid gap-6">
      <AutoRefresh
        active={investigations.some((i) => i.status === "queued" || i.status === "running")}
      />
      <form className="flex flex-wrap items-end gap-2" action={`/w/${orgSlug}/debugging`}>
        <Field label="Project" htmlFor="project">
          <Select id="project" name="project" defaultValue={project.id} className="w-72">
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} · {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" variant="outline">
          Show
        </Button>
      </form>

      <Card>
        <CardHeader>
          <CardTitle>New investigation in {project.name}</CardTitle>
          <CardDescription>
            Inputs are treated as data, never as instructions. The investigation uses project
            knowledge, read-only tools the policy allows for you, and the repository file when the
            project has an active GitHub integration.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm
            action={createDebugInvestigation.bind(null, project.id, orgSlug)}
            submitLabel="Investigate"
          >
            <div className="grid gap-4 md:grid-cols-[1fr_16rem]">
              <Field label="What is wrong?" htmlFor="title">
                <Input
                  id="title"
                  name="title"
                  required
                  maxLength={300}
                  placeholder="Orders fail to save in UAT"
                />
              </Field>
              <Field label="Environment" htmlFor="environmentId">
                <Select id="environmentId" name="environmentId" defaultValue={defaultEnvironment}>
                  <option value="">None (no tools)</option>
                  {environments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name} ({label(e.kind)})
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {INPUTS.map((input) => (
              <Field key={input.name} label={input.label} htmlFor={input.name}>
                <Textarea
                  id={input.name}
                  name={input.name}
                  rows={input.rows}
                  maxLength={20000}
                  className="font-mono text-xs"
                />
              </Field>
            ))}
            <div className="grid gap-4 md:grid-cols-2">
              <Field
                label="Repository file"
                htmlFor="repositoryPath"
                hint="Read from the project's GitHub repository."
              >
                <Input
                  id="repositoryPath"
                  name="repositoryPath"
                  maxLength={500}
                  placeholder="src/orders/create.ts"
                />
              </Field>
              <Field
                label="Branch or commit"
                htmlFor="repositoryRef"
                hint="Defaults to the repository's default branch."
              >
                <Input id="repositoryRef" name="repositoryRef" maxLength={200} />
              </Field>
            </div>
          </ActionForm>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recent investigations</CardTitle>
        </CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {investigations.length === 0 && (
            <p className="px-5 pb-4 text-sm text-muted-foreground">None yet.</p>
          )}
          {investigations.map((i) => (
            <Link
              key={i.id}
              href={`/w/${orgSlug}/investigations/${i.id}`}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm hover:bg-muted/40"
            >
              <span className="min-w-0 flex-1 truncate">
                {i.ticketNumber ? (
                  <span className="font-mono text-muted-foreground">#{i.ticketNumber} </span>
                ) : null}
                {i.title}
              </span>
              <span className="text-xs text-muted-foreground">
                {i.triggerType === "automatic" ? "Automatic" : (i.requestedByName ?? "—")} ·{" "}
                {formatDateTime(i.createdAt)}
              </span>
              <StatusBadge tone={INVESTIGATION_TONE[i.status]}>{label(i.status)}</StatusBadge>
            </Link>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
