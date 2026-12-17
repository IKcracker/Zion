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

/**
 * Underlined section tabs for a detail page (Linear / Vercel). Each tab is a link, so a tab is a
 * shareable URL and the browser's back button moves between tabs.
 */
export function TabNav({
  label,
  items,
}: {
  label: string;
  items: { href: string; label: string; active: boolean; count?: number; alert?: boolean }[];
}) {
  return (
    <nav aria-label={label} className="mb-6 flex gap-1 overflow-x-auto border-b border-border">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          scroll={false}
          aria-current={item.active ? "page" : undefined}
          className={cn(
            "relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-t-md px-2.5 text-[13px] whitespace-nowrap transition-colors",
            item.active
              ? "font-medium text-foreground after:absolute after:inset-x-1.5 after:-bottom-px after:h-0.5 after:rounded-full after:bg-primary"
              : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
          )}
        >
          {item.label}
          {item.count !== undefined && (
            <span
              className={cn(
                "rounded-full px-1.5 text-[11px] tabular-nums",
                item.alert ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground",
              )}
            >
              {item.count}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}

/** A row of key figures on one bordered strip (no links): the top of a list or detail page. */
export function StatStrip({
  label,
  items,
}: {
  label: string;
  items: { name: string; value: ReactNode; note?: ReactNode; tone?: "warning" | "error" }[];
}) {
  return (
    <section aria-label={label} className="overflow-hidden rounded-lg border border-border">
      <dl className="flex flex-wrap gap-px bg-border">
        {items.map((item) => (
          <div
            key={item.name}
            className="flex grow basis-[45%] flex-col gap-1 bg-surface px-4 py-3 sm:basis-[30%] lg:basis-0"
          >
            <dt className="text-xs text-muted-foreground">{item.name}</dt>
            <dd className="text-xl font-semibold tracking-tight tabular-nums">{item.value}</dd>
            {item.note && (
              <dd
                className={cn(
                  "text-xs",
                  item.tone === "error"
                    ? "text-destructive"
                    : item.tone === "warning"
                      ? "text-warning"
                      : "text-muted-foreground",
                )}
              >
                {item.note}
              </dd>
            )}
          </div>
        ))}
      </dl>
    </section>
  );
}
