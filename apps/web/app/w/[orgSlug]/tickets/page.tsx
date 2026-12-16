import { Card, CardContent } from "@zion/ui/components/card";
import { Checkbox, Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { cn } from "@zion/ui/lib/utils";
import { TICKET_CATEGORIES, TICKET_PRIORITIES } from "@zion/validators";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createTicket } from "@/app/support-actions";
import { ActionForm } from "@/components/action-form";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import {
  formatDateTime,
  label,
  PRIORITY_TONE,
  SOURCE_LABEL,
  TICKET_STATUS_TONE,
} from "@/lib/format";
import type { Project, Ticket } from "@/lib/types";

export const metadata: Metadata = { title: "Support tickets" };

type Props = PageProps<"/w/[orgSlug]/tickets">;

export default function TicketsPage({ params, searchParams }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Support tickets"
        description="Tickets from integrations and your team. Investigations gather evidence and draft replies; nothing reaches a customer without a second person's approval."
      />
      <Suspense fallback={<ListSkeleton />}>
        <Tickets params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const VIEWS = [
  { key: "open", label: "Open" },
  { key: "triage", label: "Needs a project" },
  { key: "all", label: "All" },
] as const;

async function Tickets({ params, searchParams }: Props) {
  const { orgSlug } = await params;
  const view =
    (await searchParams).view === "triage"
      ? "triage"
      : (await searchParams).view === "all"
        ? "all"
        : "open";
  const org = await getWorkspace(orgSlug);
  const [{ tickets, canTriage }, projects] = await Promise.all([
    apiGet<{ tickets: Ticket[]; canTriage: boolean }>(
      `/tickets${qs({ organisationId: org.id, triage: view === "triage" ? "true" : undefined })}`,
    ),
    apiGet<Project[]>(`/projects${qs({ organisationId: org.id })}`),
  ]);
  const shown =
    view === "open"
      ? tickets.filter((t) => t.status !== "resolved" && t.status !== "closed")
      : tickets;
  const canAdmin = org.role === "owner" || org.role === "admin";

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav aria-label="Ticket views" className="flex gap-1">
          {VIEWS.filter((v) => v.key !== "triage" || canTriage).map((v) => (
            <Link
              key={v.key}
              href={`/w/${orgSlug}/tickets${v.key === "open" ? "" : `?view=${v.key}`}`}
              aria-current={view === v.key ? "page" : undefined}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm",
                view === v.key
                  ? "bg-primary/10 font-medium text-primary"
                  : "text-muted-foreground hover:bg-muted",
              )}
            >
              {v.label}
            </Link>
          ))}
        </nav>
        {canAdmin && (
          <Link
            className="text-sm text-primary hover:underline"
            href={`/w/${orgSlug}/settings/integrations`}
          >
            Ticket integrations
          </Link>
        )}
      </div>

      {projects.length > 0 && (
        <Disclosure summary="New ticket">
          <ActionForm action={createTicket.bind(null, orgSlug)} submitLabel="Create ticket">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Project" htmlFor="projectId">
                <Select id="projectId" name="projectId" required>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} · {p.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Subject" htmlFor="subject">
                <Input id="subject" name="subject" required maxLength={300} />
              </Field>
            </div>
            <Field label="Description" htmlFor="description">
              <Textarea id="description" name="description" rows={5} maxLength={50000} />
            </Field>
            <div className="grid gap-4 md:grid-cols-4">
              <Field label="Priority" htmlFor="priority">
                <Select id="priority" name="priority" defaultValue="medium">
                  {TICKET_PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {label(p)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Category" htmlFor="category">
                <Select id="category" name="category" defaultValue="uncategorised">
                  {TICKET_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {label(c)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Reporter name" htmlFor="reporterName">
                <Input id="reporterName" name="reporterName" maxLength={200} />
              </Field>
              <Field label="Reporter email" htmlFor="reporterEmail">
                <Input id="reporterEmail" name="reporterEmail" type="email" maxLength={254} />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox name="investigate" /> Start an AI investigation now
            </label>
          </ActionForm>
        </Disclosure>
      )}

      {shown.length === 0 ? (
        <EmptyState
          title={view === "triage" ? "Nothing waiting for a project" : "No tickets"}
          description={
            view === "triage"
              ? "Tickets that no routing rule matched appear here for an owner, admin or manager to assign."
              : "Create a ticket, or connect Zoho Desk, GitHub or a webhook in ticket integrations."
          }
        />
      ) : (
        <Card>
          <CardContent className="divide-y divide-border p-0">
            {shown.map((t) => (
              <Link
                key={t.id}
                href={`/w/${orgSlug}/tickets/${t.id}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm hover:bg-muted/40"
              >
                <span className="w-14 font-mono text-muted-foreground">#{t.number}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{t.subject}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {t.projectName ? `${t.projectCode} · ${t.projectName}` : "No project yet"} ·{" "}
                    {SOURCE_LABEL[t.source]}
                    {t.externalNumber ? ` ${t.externalNumber}` : ""} · {formatDateTime(t.createdAt)}
                  </span>
                </span>
                {(t.pendingReplies ?? 0) > 0 && (
                  <StatusBadge tone="warning">Reply awaiting approval</StatusBadge>
                )}
                <StatusBadge tone={PRIORITY_TONE[t.priority]}>{label(t.priority)}</StatusBadge>
                <StatusBadge tone={TICKET_STATUS_TONE[t.status]}>{label(t.status)}</StatusBadge>
              </Link>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
