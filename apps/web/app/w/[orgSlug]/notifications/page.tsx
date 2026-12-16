import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Checkbox } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { NOTIFICATION_KINDS } from "@zion/validators";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { markNotificationsRead, saveNotificationPreferences } from "@/app/automation-actions";
import { ActionForm } from "@/components/action-form";
import { ListSkeleton, PageHeader } from "@/components/page";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { formatDateTime, NOTIFICATION_LABEL } from "@/lib/format";
import type { AppNotification } from "@/lib/types";

export const metadata: Metadata = { title: "Notifications" };

type Props = PageProps<"/w/[orgSlug]/notifications">;

export default function NotificationsPage({ params }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Notifications"
        description="Approval requests, failed runs and workflow messages for you in this workspace."
      />
      <Suspense fallback={<ListSkeleton />}>
        <Notifications params={params} />
      </Suspense>
    </div>
  );
}

const SAFE_LINK = /^[a-z0-9/_-]{1,200}$/;

async function Notifications({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const [{ items, unread }, prefs] = await Promise.all([
    apiGet<{ items: AppNotification[]; unread: number }>(
      `/notifications${qs({ organisationId: org.id, limit: "100" })}`,
    ),
    apiGet<{ muted: string[] }>(`/notification-preferences${qs({ organisationId: org.id })}`),
  ]);
  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle>Inbox</CardTitle>
            <CardDescription>{unread} unread</CardDescription>
          </div>
          {unread > 0 && (
            <ActionForm
              action={markNotificationsRead.bind(null, org.id, "all")}
              submitLabel="Mark all read"
              variant="outline"
              inline
            />
          )}
        </CardHeader>
        <CardContent className="p-0">
          {items.length === 0 ? (
            <div className="px-5 pb-5">
              <EmptyState
                title="Nothing yet"
                description="Notifications from agents and workflows appear here."
              />
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((n) => (
                <li
                  key={n.id}
                  className="flex flex-wrap items-start gap-x-4 gap-y-1 px-5 py-3 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <p className={n.readAt ? "" : "font-medium"}>
                      {n.link && SAFE_LINK.test(n.link) ? (
                        <Link className="hover:underline" href={`/w/${orgSlug}/${n.link}`}>
                          {n.title}
                        </Link>
                      ) : (
                        n.title
                      )}
                    </p>
                    {n.body && <p className="text-muted-foreground">{n.body}</p>}
                    <p className="text-xs text-muted-foreground">
                      {NOTIFICATION_LABEL[n.kind] ?? n.kind} · {formatDateTime(n.createdAt)}
                    </p>
                  </div>
                  {!n.readAt && (
                    <div className="flex items-center gap-2">
                      <StatusBadge tone="info">New</StatusBadge>
                      <ActionForm
                        action={markNotificationsRead.bind(null, org.id, [n.id])}
                        submitLabel="Mark read"
                        variant="ghost"
                        size="sm"
                        inline
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>What to notify me about</CardTitle>
          <CardDescription>In-app only. Nothing is emailed or sent outside Zion.</CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm
            action={saveNotificationPreferences.bind(null, org.id)}
            submitLabel="Save preferences"
          >
            <div className="grid gap-2">
              {NOTIFICATION_KINDS.map((kind) => (
                <label key={kind} className="flex items-center gap-2 text-sm">
                  <Checkbox name={`notify.${kind}`} defaultChecked={!prefs.muted.includes(kind)} />
                  {NOTIFICATION_LABEL[kind]}
                </label>
              ))}
            </div>
          </ActionForm>
        </CardContent>
      </Card>
    </div>
  );
}
