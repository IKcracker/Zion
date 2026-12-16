import { EmptyState, Skeleton } from "@zion/ui/components/states";
import { cn } from "@zion/ui/lib/utils";
import { Lock, Plus } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="grid max-w-2xl gap-1">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function PermissionDenied({ what }: { what: string }) {
  return (
    <EmptyState
      icon={<Lock />}
      title="You do not have access to this"
      description={`Your role does not allow you to ${what}. Ask an organisation owner or admin if you need access.`}
    />
  );
}

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="grid gap-2" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-14" />
      ))}
    </div>
  );
}

/** Collapsible section for secondary create forms, so lists stay primary. */
export function Disclosure({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="group rounded-lg border border-border bg-surface">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-3 text-sm font-medium transition-colors marker:hidden hover:bg-muted/60 [&::-webkit-details-marker]:hidden">
        {/* The plus turns into a cross while the form is open. */}
        <Plus
          aria-hidden
          className="size-4 text-primary transition-transform duration-200 group-open:rotate-45"
        />
        {summary}
      </summary>
      <div className="border-t border-border p-4">{children}</div>
    </details>
  );
}

/**
 * A segmented control of views over one list (Open / Needs a project / All). Each view is a link,
 * so views are shareable URLs and work without JavaScript.
 */
export function ViewTabs({
  label,
  items,
}: {
  label: string;
  items: { href: string; label: string; active: boolean; count?: number }[];
}) {
  return (
    <nav
      aria-label={label}
      className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-lg border border-border bg-surface p-0.5"
    >
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.active ? "page" : undefined}
          className={cn(
            "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[13px] whitespace-nowrap transition-colors",
            item.active
              ? "bg-muted font-medium text-foreground shadow-card"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {item.label}
          {item.count !== undefined && (
            <span className="text-xs text-muted-foreground tabular-nums">{item.count}</span>
          )}
        </Link>
      ))}
    </nav>
  );
}
