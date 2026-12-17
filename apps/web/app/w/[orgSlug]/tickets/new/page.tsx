import { Checkbox, Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { TICKET_CATEGORIES, TICKET_PRIORITIES } from "@zion/validators";
import { ArrowLeft, FolderKanban } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createTicket } from "@/app/support-actions";
import { ActionForm } from "@/components/action-form";
import { ListSkeleton } from "@/components/page";
import { getWorkspace } from "@/lib/data";
import { label } from "@/lib/format";
import { getScope } from "@/lib/scope";

export const metadata: Metadata = { title: "New ticket" };

type Props = PageProps<"/w/[orgSlug]/tickets/new">;

export default function NewTicketPage({ params }: Props) {
  return (
    <div data-ticket-open className="flex h-full min-h-0 flex-col">
      <Suspense
        fallback={
          <div className="p-6">
            <ListSkeleton rows={5} />
          </div>
        }
      >
        <NewTicket params={params} />
      </Suspense>
    </div>
  );
}

async function NewTicket({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const { projects, projectId } = await getScope(org.id);
  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <Link
          href={`/w/${orgSlug}/tickets`}
          className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft aria-hidden className="size-4" />
          <span className="sr-only">Back to the inbox</span>
        </Link>
        <h1 className="text-sm font-semibold">New ticket</h1>
      </header>
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-2xl px-4 py-8 md:px-6">
          {projects.length === 0 ? (
            <EmptyState
              icon={<FolderKanban />}
              title="No project to file it under"
              description="Tickets belong to a project. Create a project first, or ask to be assigned to one."
            />
          ) : (
            <ActionForm action={createTicket.bind(null, orgSlug)} submitLabel="Create ticket">
              <Field label="Subject" htmlFor="subject">
                <Input
                  id="subject"
                  name="subject"
                  required
                  maxLength={300}
                  placeholder="Checkout fails with a 502 after payment"
                  autoFocus
                />
              </Field>
              <Field
                label="Description"
                htmlFor="description"
                hint="What happened, what was expected, and anything the team should check."
              >
                <Textarea id="description" name="description" rows={8} maxLength={50000} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Project" htmlFor="projectId">
                  <Select
                    id="projectId"
                    name="projectId"
                    required
                    defaultValue={projectId ?? undefined}
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} · {p.name}
                      </option>
                    ))}
                  </Select>
                </Field>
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
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Reporter name" htmlFor="reporterName">
                  <Input id="reporterName" name="reporterName" maxLength={200} />
                </Field>
                <Field label="Reporter email" htmlFor="reporterEmail">
                  <Input id="reporterEmail" name="reporterEmail" type="email" maxLength={254} />
                </Field>
              </div>
              <label className="flex items-start gap-2 rounded-lg border border-border bg-surface p-3 text-sm">
                <Checkbox name="investigate" className="mt-0.5" />
                <span>
                  <span className="font-medium">Start an AI investigation now</span>
                  <span className="block text-xs text-muted-foreground">
                    Read-only: it gathers evidence from the project&apos;s knowledge, repository and
                    allowed tools, and drafts a reply for approval.
                  </span>
                </span>
              </label>
            </ActionForm>
          )}
        </div>
      </div>
    </>
  );
}
