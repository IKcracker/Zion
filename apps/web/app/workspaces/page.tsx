import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createOrganisation } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { AppFrame } from "@/components/app-frame";
import { ListSkeleton, PageHeader } from "@/components/page";
import { getMe } from "@/lib/data";
import { ROLE_LABEL } from "@/lib/format";

export const metadata: Metadata = { title: "Workspaces" };

export default function WorkspacesPage() {
  return (
    <AppFrame>
      <PageHeader
        title="Your workspaces"
        description="Each organisation is a fully isolated workspace."
      />
      <div className="grid gap-6">
        <Suspense fallback={<ListSkeleton rows={2} />}>
          <WorkspaceList />
        </Suspense>
        <Card>
          <CardHeader>
            <CardTitle>Create an organisation</CardTitle>
            <CardDescription>You become its owner. Invite your team afterwards.</CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm
              action={createOrganisation}
              submitLabel="Create organisation"
              pendingLabel="Creating…"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Name" htmlFor="org-name">
                  <Input id="org-name" name="name" required minLength={2} maxLength={100} />
                </Field>
                <Field
                  label="Workspace URL"
                  htmlFor="org-slug"
                  hint="3–48 lowercase letters, digits or hyphens."
                >
                  <Input
                    id="org-slug"
                    name="slug"
                    required
                    pattern="[a-z0-9][a-z0-9\-]{1,46}[a-z0-9]"
                    placeholder="acme-ops"
                  />
                </Field>
              </div>
            </ActionForm>
          </CardContent>
        </Card>
      </div>
    </AppFrame>
  );
}

async function WorkspaceList() {
  const { organisations } = await getMe();
  if (organisations.length === 0) {
    return (
      <EmptyState
        title="You are not in any organisation yet"
        description="Create one below, or open the invitation link a teammate sent you."
      />
    );
  }
  return (
    <Card>
      <ul className="divide-y divide-border">
        {organisations.map((org) => (
          <li key={org.id}>
            <Link
              href={`/w/${org.slug}`}
              className="flex items-center justify-between gap-3 px-5 py-4 hover:bg-muted/50"
            >
              <div>
                <p className="text-sm font-medium">{org.name}</p>
                <p className="font-mono text-xs text-muted-foreground">/w/{org.slug}</p>
              </div>
              <StatusBadge tone={org.role === "owner" ? "info" : "neutral"}>
                {ROLE_LABEL[org.role] ?? org.role}
              </StatusBadge>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
