import { isAdminRole } from "@zion/auth/permissions";
import { Card, CardContent, CardHeader, CardTitle } from "@zion/ui/components/card";
import { EmptyState, Skeleton } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import { Check, Circle } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/page";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { HEALTH_TONE, label, ROLE_LABEL, statusTone } from "@/lib/format";
import type { Client, Member, Onboarding, Project } from "@/lib/types";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage({ params }: PageProps<"/w/[orgSlug]">) {
  return (
    <Suspense
      fallback={
        <div className="grid gap-6">
          <Skeleton className="h-10 w-64" />
          <div className="grid gap-4 sm:grid-cols-3">
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
          <ListSkeleton />
        </div>
      }
    >
      <Dashboard params={params} />
    </Suspense>
  );
}

async function Dashboard({ params }: Pick<PageProps<"/w/[orgSlug]">, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const scope = qs({ organisationId: org.id });
  const [clients, projects, members, onboarding] = await Promise.all([
    apiGet<Client[]>(`/clients${scope}`),
    apiGet<Project[]>(`/projects${scope}`),
    apiGet<Member[]>(`/organisations/${org.id}/members`),
    apiGet<Onboarding>(`/organisations/${org.id}/onboarding`),
  ]);
  const active = projects.filter((p) => !["archived", "cancelled", "completed"].includes(p.status));
  const atRisk = projects.filter((p) => p.health === "at_risk" || p.health === "off_track");
  const base = `/w/${org.slug}`;

  const stats = [
    { label: "Clients", value: clients.length, href: `${base}/clients` },
    { label: "Active projects", value: active.length, href: `${base}/projects` },
    { label: "Team members", value: members.length, href: `${base}/team` },
  ];

  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{org.name}</h1>
        <p className="text-sm text-muted-foreground">
          You are signed in as {ROLE_LABEL[org.role] ?? org.role}.
          {isAdminRole(org.role) ? "" : " You see the clients and projects you are assigned to."}
        </p>
      </div>
      {onboarding.completed < onboarding.total && (
        <OnboardingCard onboarding={onboarding} base={base} />
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        {stats.map((stat) => (
          <Link key={stat.label} href={stat.href}>
            <Card className="transition-colors hover:border-primary/40">
              <CardHeader>
                <CardTitle className="text-muted-foreground font-normal">{stat.label}</CardTitle>
                <p className="text-2xl font-semibold">{stat.value}</p>
              </CardHeader>
            </Card>
          </Link>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Projects needing attention</CardTitle>
        </CardHeader>
        <CardContent>
          {atRisk.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No project is marked at risk or off track.
            </p>
          ) : (
            <ProjectList base={base} projects={atRisk} />
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Recently updated projects</CardTitle>
        </CardHeader>
        <CardContent>
          {projects.length === 0 ? (
            <EmptyState
              title="No projects yet"
              description="Create a client, then add its first project."
              action={
                <Link className="text-sm text-primary hover:underline" href={`${base}/clients`}>
                  Go to clients
                </Link>
              }
            />
          ) : (
            <ProjectList
              base={base}
              projects={[...projects]
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
                .slice(0, 5)}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function ProjectList({ base, projects }: { base: string; projects: Project[] }) {
  return (
    <ul className="divide-y divide-border">
      {projects.map((project) => (
        <li key={project.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <Link href={`${base}/projects/${project.id}`} className="min-w-0">
            <p className="truncate text-sm font-medium hover:underline">
              <span className="font-mono text-xs text-muted-foreground">{project.code}</span>{" "}
              {project.name}
            </p>
            <p className="text-xs text-muted-foreground">{project.clientName}</p>
          </Link>
          <div className="flex gap-2">
            <StatusBadge tone={statusTone(project.status)}>{label(project.status)}</StatusBadge>
            <StatusBadge tone={HEALTH_TONE[project.health]}>{label(project.health)}</StatusBadge>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Setup checklist (ZION-108): counts only, so every member sees the organisation's progress. */
function OnboardingCard({ onboarding, base }: { onboarding: Onboarding; base: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Get set up</CardTitle>
        <p className="text-sm text-muted-foreground">
          {onboarding.completed} of {onboarding.total} done.{" "}
          <Link className="text-primary hover:underline" href="/docs/getting-started">
            Read the setup guide
          </Link>
        </p>
      </CardHeader>
      <CardContent>
        <ol className="grid gap-2 sm:grid-cols-2">
          {onboarding.steps.map((step) => (
            <li key={step.key} className="flex items-center gap-2 text-sm">
              {step.done ? (
                <Check className="size-4 shrink-0 text-success" aria-hidden />
              ) : (
                <Circle className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              )}
              {step.done ? (
                <span className="text-muted-foreground line-through">{step.title}</span>
              ) : (
                <Link className="hover:underline" href={`${base}/${step.href}`}>
                  {step.title}
                </Link>
              )}
              <span className="sr-only">{step.done ? "(done)" : "(to do)"}</span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
