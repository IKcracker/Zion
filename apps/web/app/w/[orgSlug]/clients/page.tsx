import { can } from "@zion/auth/permissions";
import { Card } from "@zion/ui/components/card";
import { Field, Input, Textarea } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createClient } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { label, statusTone } from "@/lib/format";
import type { Client } from "@/lib/types";

export const metadata: Metadata = { title: "Clients" };

export default function ClientsPage({ params }: PageProps<"/w/[orgSlug]/clients">) {
  return (
    <>
      <PageHeader
        title="Clients"
        description="Customers you deliver projects for. Members only see clients they are assigned to."
      />
      <Suspense fallback={<ListSkeleton />}>
        <Clients params={params} />
      </Suspense>
    </>
  );
}

async function Clients({ params }: Pick<PageProps<"/w/[orgSlug]/clients">, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const clients = await apiGet<Client[]>(`/clients${qs({ organisationId: org.id })}`);
  const canCreate = can(org.role, "clients.create");

  return (
    <div className="grid gap-6">
      {canCreate && (
        <Disclosure summary="New client">
          <ActionForm
            action={createClient.bind(null, org.id, org.slug)}
            submitLabel="Create client"
            pendingLabel="Creating…"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" htmlFor="name">
                <Input id="name" name="name" required maxLength={120} />
              </Field>
              <Field label="Industry" htmlFor="industry">
                <Input id="industry" name="industry" maxLength={100} />
              </Field>
              <Field label="Primary contact" htmlFor="primaryContact">
                <Input id="primaryContact" name="primaryContact" maxLength={120} />
              </Field>
              <Field label="Contact email" htmlFor="contactEmail">
                <Input id="contactEmail" name="contactEmail" type="email" />
              </Field>
              <Field label="Website" htmlFor="website">
                <Input id="website" name="website" type="url" placeholder="https://" />
              </Field>
              <Field label="Slug" htmlFor="slug" hint="Optional. Generated from the name.">
                <Input id="slug" name="slug" pattern="[a-z0-9][a-z0-9\-]{0,62}" />
              </Field>
            </div>
            <Field label="Description" htmlFor="description">
              <Textarea id="description" name="description" maxLength={2000} />
            </Field>
          </ActionForm>
        </Disclosure>
      )}
      {clients.length === 0 ? (
        <EmptyState
          title="No clients yet"
          description={
            canCreate
              ? "Create your first client to start adding projects."
              : "You have not been assigned to any client yet."
          }
        />
      ) : (
        <Card>
          <ul className="divide-y divide-border">
            {clients.map((client) => (
              <li key={client.id}>
                <Link
                  href={`/w/${org.slug}/clients/${client.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-muted/50"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{client.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {client.industry || "No industry"} · {client.projectCount ?? 0} project
                      {client.projectCount === 1 ? "" : "s"}
                    </p>
                  </div>
                  <StatusBadge tone={statusTone(client.status)}>{label(client.status)}</StatusBadge>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
