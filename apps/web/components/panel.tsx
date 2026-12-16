import { cn } from "@zion/ui/lib/utils";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

/**
 * A bordered section with a slim title row: the building block of overview pages (Vercel/Linear
 * style). Prefer a Panel with rows or a table inside over a grid of separate cards.
 */
export function Panel({
  id,
  title,
  description,
  action,
  children,
  className,
}: {
  /** Used to label the section for assistive technology. */
  id: string;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn("min-w-0 rounded-lg border border-border bg-surface", className)}
    >
      <div className="flex min-h-11 items-center justify-between gap-3 border-b border-border px-4 py-2">
        <div className="min-w-0">
          <h2 id={id} className="truncate text-sm font-medium">
            {title}
          </h2>
          {description && <p className="truncate text-xs text-muted-foreground">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The "View all" link in a panel's title row. */
export function PanelLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex shrink-0 items-center gap-0.5 rounded-sm text-xs text-muted-foreground transition-colors hover:text-foreground"
    >
      {children}
      <ChevronRight aria-hidden className="size-3.5" />
    </Link>
  );
}

/** A one-line message inside a panel when it has nothing to list. */
export function PanelEmpty({ children }: { children: ReactNode }) {
  return <p className="px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}
