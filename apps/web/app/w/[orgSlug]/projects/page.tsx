import { Card } from "@zion/ui/components/card";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { scrollRegion } from "@zion/ui/lib/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ListSkeleton, PageHeader } from "@/components/page";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { formatDate, HEALTH_TONE, healthLabel, label, statusTone } from "@/lib/format";
import type { Project } from "@/lib/types";

export const metadata: Metadata = { title: "Projects" };

export default function ProjectsPage({ params }: PageProps<"/w/[orgSlug]/projects">) {
  return (
    <>
      <PageHeader
        title="Projects"
        description="Projects you can access. New projects are created from their client's page."
      />
      <Suspense fallback={<ListSkeleton rows={6} />}>
        <Projects params={params} />
      </Suspense>
    </>
  );
}

async function Projects({ params }: Pick<PageProps<"/w/[orgSlug]/projects">, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const projects = await apiGet<Project[]>(`/projects${qs({ organisationId: org.id })}`);
  if (projects.length === 0) {
    return (
      <EmptyState
        title="No projects"
        description="Projects you create or are assigned to appear here."
        action={
          <Link className="text-sm link" href={`/w/${org.slug}/clients`}>
            Open clients
          </Link>
        }
      />
    );
  }
  return (
    <Card className="overflow-x-auto" {...scrollRegion("Projects")}>
      <table className="w-full min-w-160 text-sm">
        <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-5 py-3 font-medium">Project</th>
            <th className="px-3 py-3 font-medium">Client</th>
            <th className="px-3 py-3 font-medium">Status</th>
            <th className="px-3 py-3 font-medium">Health</th>
            <th className="px-5 py-3 font-medium">Target</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {projects.map((project) => (
            <tr key={project.id} className="hover:bg-muted/50">
              <td className="px-5 py-3">
                <Link
                  href={`/w/${org.slug}/projects/${project.id}`}
                  className="font-medium hover:underline"
                >
                  <span className="font-mono text-xs text-muted-foreground">{project.code}</span>{" "}
                  {project.name}
                </Link>
              </td>
              <td className="px-3 py-3 text-muted-foreground">{project.clientName}</td>
              <td className="px-3 py-3">
                <StatusBadge tone={statusTone(project.status)}>{label(project.status)}</StatusBadge>
              </td>
              <td className="px-3 py-3">
                <StatusBadge tone={HEALTH_TONE[project.health]}>
                  {healthLabel(project.health)}
                </StatusBadge>
              </td>
              <td className="px-5 py-3 text-muted-foreground">{formatDate(project.targetDate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
