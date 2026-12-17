import { Skeleton } from "@zion/ui/components/states";
import { Suspense } from "react";
import { TicketInbox } from "@/components/ticket-inbox";
import { apiGet, qs } from "@/lib/api";
import { getMe, getWorkspace } from "@/lib/data";
import { getScope } from "@/lib/scope";
import type { Ticket } from "@/lib/types";

/**
 * The Support Desk (docs/UI_UX_SPECIFICATION.md §7): the inbox on the left and the open ticket to
 * its right, which itself splits into the conversation and the AI investigation panel. The frame
 * fills the area under the header and each column scrolls on its own. On small screens the inbox
 * and the ticket take turns: a page that marks itself data-ticket-open replaces the inbox.
 */
export default function SupportDeskLayout({
  children,
  params,
}: LayoutProps<"/w/[orgSlug]/tickets">) {
  return (
    <div
      data-fullbleed
      className="group/desk grid h-[calc(100dvh-3rem)] min-h-0 lg:grid-cols-[21rem_minmax(0,1fr)]"
    >
      <aside
        aria-label="Ticket inbox"
        className="relative flex min-h-0 flex-col border-r border-border bg-sidebar/60 max-lg:group-has-[[data-ticket-open]]/desk:hidden"
      >
        <Suspense fallback={<InboxSkeleton />}>
          <Inbox params={params} />
        </Suspense>
      </aside>
      <div className="min-h-0 min-w-0 max-lg:hidden max-lg:group-has-[[data-ticket-open]]/desk:block">
        {children}
      </div>
    </div>
  );
}

function InboxSkeleton() {
  return (
    <div className="grid gap-2 p-3" aria-busy="true" aria-label="Loading tickets">
      <Skeleton className="h-7 w-24" />
      <Skeleton className="h-8" />
      <Skeleton className="h-7" />
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} className="h-12" />
      ))}
    </div>
  );
}

async function Inbox({ params }: Pick<LayoutProps<"/w/[orgSlug]/tickets">, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const [{ tickets, canTriage }, me, { projects, project }] = await Promise.all([
    apiGet<{ tickets: Ticket[]; canTriage: boolean }>(`/tickets${qs({ organisationId: org.id })}`),
    getMe(),
    getScope(org.id),
  ]);
  return (
    <TicketInbox
      // A new header project starts the inbox again, filtered to it.
      key={project?.id ?? "all"}
      initialProject={project?.code ?? ""}
      orgSlug={orgSlug}
      meId={me.profile.id}
      canTriage={canTriage}
      canCreate={projects.length > 0}
      canAdmin={org.role === "owner" || org.role === "admin"}
      // Only what the list shows crosses to the browser: descriptions stay on the server.
      tickets={tickets.map((t) => ({
        id: t.id,
        number: t.number,
        subject: t.subject,
        status: t.status,
        priority: t.priority,
        source: t.source,
        projectId: t.projectId,
        projectCode: t.projectCode,
        clientName: t.clientName,
        reporterName: t.reporterName,
        reporterEmail: t.reporterEmail,
        assignedTo: t.assignedTo,
        assigneeName: t.assigneeName,
        createdAt: t.createdAt,
        pendingReplies: t.pendingReplies,
      }))}
    />
  );
}
