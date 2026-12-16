import { cn } from "@zion/ui/lib/utils";
import { Bell, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { getAttention, getWorkspace } from "@/lib/data";

/**
 * Approvals waiting and unread notifications, in the header on every page. Counts come from the
 * attention endpoint, which counts only what the signed-in person may see.
 */
export async function HeaderIndicators({ orgSlug }: { orgSlug: string }) {
  const org = await getWorkspace(orgSlug);
  const attention = await getAttention(org.id).catch(() => null);
  const approvals = attention
    ? attention.toolApprovals +
      attention.workflowApprovals +
      attention.replyApprovals +
      attention.codeProposals
    : 0;
  const unread = attention?.unreadNotifications ?? 0;
  const base = `/w/${org.slug}`;
  return (
    <div className="flex items-center gap-1">
      {approvals > 0 && (
        <Link
          href={`${base}/approvals`}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2 text-[13px] font-medium transition-colors hover:border-border-strong"
        >
          <ShieldCheck aria-hidden className="size-4 text-warning" />
          <span className="tabular-nums">{approvals}</span>
          <span className="hidden sm:inline">to approve</span>
          <span className="sr-only sm:hidden">to approve</span>
        </Link>
      )}
      <Link
        href={`${base}/notifications`}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        className="relative inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <Bell aria-hidden className="size-4" />
        {unread > 0 && (
          <span
            aria-hidden
            className={cn(
              "absolute top-1 right-1 flex min-w-3.5 items-center justify-center rounded-full bg-brand px-0.5 text-[9px] leading-3.5 font-semibold text-brand-foreground tabular-nums",
            )}
          >
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </Link>
    </div>
  );
}
