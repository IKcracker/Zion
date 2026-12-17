import { cn } from "@zion/ui/lib/utils";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * A collapsible section of a right-hand context panel (AI Workspace, Support Desk). Native
 * `<details>`, so it works without JavaScript and keyboard users get the disclosure for free.
 */
export function PanelSection({
  title,
  icon: Icon,
  children,
  count,
  action,
  open = true,
  id,
}: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
  count?: number;
  action?: ReactNode;
  open?: boolean;
  id?: string;
}) {
  return (
    <details open={open} id={id} className="group scroll-mt-14 border-b border-border">
      <summary className="flex h-10 cursor-pointer list-none items-center gap-2 px-4 text-[13px] font-medium marker:hidden hover:bg-muted/40 [&::-webkit-details-marker]:hidden">
        <Icon aria-hidden className="size-4 text-muted-foreground" />
        <span className="flex-1">{title}</span>
        {action}
        {count !== undefined && (
          <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
        )}
      </summary>
      <div className="px-4 pb-4">{children}</div>
    </details>
  );
}

/** A name/value row inside a panel section. */
export function PanelRow({
  name,
  children,
  className,
}: {
  name: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3 py-1 text-[13px]", className)}>
      <dt className="shrink-0 text-muted-foreground">{name}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  );
}

/** A small uppercase-free label that introduces a group inside a section. */
export function PanelLabel({ children }: { children: ReactNode }) {
  return <p className="mb-1.5 text-xs font-medium text-muted-foreground">{children}</p>;
}
