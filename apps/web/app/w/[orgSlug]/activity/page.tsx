import { isAdminRole } from "@zion/auth/permissions";
import { Button } from "@zion/ui/components/button";
import { Card } from "@zion/ui/components/card";
import { EmptyState } from "@zion/ui/components/states";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ListSkeleton, PageHeader, PermissionDenied } from "@/components/page";
import { api, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { formatDateTime, label } from "@/lib/format";
import type { AuditEntry } from "@/lib/types";

export const metadata: Metadata = { title: "Activity" };

type Props = PageProps<"/w/[orgSlug]/activity">;

export default function ActivityPage({ params, searchParams }: Props) {
  return (
    <>
      <PageHeader
        title="Activity"
        description="Append-only audit trail of changes in this organisation."
      />
      <Suspense fallback={<ListSkeleton rows={8} />}>
        <Activity params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

function describe(entry: AuditEntry): string {
  const [table, op] = entry.action.split(".");
  const name = typeof entry.metadata.name === "string" ? ` “${entry.metadata.name}”` : "";
  const changed = Array.isArray(entry.metadata.changed)
    ? ` (${(entry.metadata.changed as string[]).map(label).join(", ")})`
    : "";
  const verb = op === "insert" ? "created" : op === "update" ? "updated" : "deleted";
  return `${label(table?.replace(/s$/, "") ?? entry.targetType)}${name} ${verb}${changed}`;
}

async function Activity({ params, searchParams }: Props) {
  const [{ orgSlug }, { cursor }] = await Promise.all([params, searchParams]);
  const org = await getWorkspace(orgSlug);
  if (!isAdminRole(org.role)) return <PermissionDenied what="view the audit log" />;
  const page = await api<AuditEntry[]>(
    "GET",
    `/audit-logs${qs({ organisationId: org.id, cursor: typeof cursor === "string" ? cursor : undefined })}`,
  );
  const entries = page.data;
  if (entries.length === 0) return <EmptyState title="No activity recorded yet" />;
  return (
    <div className="grid gap-4">
      <Card>
        <ul className="divide-y divide-border">
          {entries.map((entry) => (
            <li
              key={entry.id}
              className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-3"
            >
              <div className="min-w-0">
                <p className="text-sm">{describe(entry)}</p>
                <p className="text-xs text-muted-foreground">
                  by {entry.actorName || entry.actorEmail || "system"}
                  {entry.requestId && <span className="font-mono"> · {entry.requestId}</span>}
                </p>
              </div>
              <time className="text-xs text-muted-foreground" dateTime={entry.createdAt}>
                {formatDateTime(entry.createdAt)}
              </time>
            </li>
          ))}
        </ul>
      </Card>
      <div className="flex justify-end gap-2">
        {cursor && (
          <Button asChild variant="outline" size="sm">
            <Link href={`/w/${org.slug}/activity`}>Newest</Link>
          </Button>
        )}
        {page.meta?.nextCursor && (
          <Button asChild variant="outline" size="sm">
            <Link
              href={`/w/${org.slug}/activity?cursor=${encodeURIComponent(page.meta.nextCursor)}`}
            >
              Older
            </Link>
          </Button>
        )}
      </div>
    </div>
  );
}
