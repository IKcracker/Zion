import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "../lib/utils";

/**
 * A neutral chip with a coloured dot (the Linear pattern): calm in dense tables, and the label, not
 * the colour, carries the meaning. Errors keep a red label so failures stand out.
 */
export const statusBadgeVariants = cva(
  "inline-flex h-5 shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface px-1.5 text-xs font-medium whitespace-nowrap",
  {
    variants: {
      tone: {
        success: "text-foreground [--dot:var(--success)]",
        warning: "text-foreground [--dot:var(--warning)]",
        error:
          "border-destructive/30 bg-destructive/10 text-destructive [--dot:var(--destructive)]",
        neutral: "text-muted-foreground [--dot:var(--faint)]",
        info: "text-foreground [--dot:var(--primary)]",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export interface StatusBadgeProps
  extends React.ComponentProps<"span">, VariantProps<typeof statusBadgeVariants> {}

/** Compact status pill. Colour is never the only signal — always pass a text label. */
export function StatusBadge({ className, tone, children, ...props }: StatusBadgeProps) {
  return (
    <span
      data-slot="status-badge"
      className={cn(statusBadgeVariants({ tone }), className)}
      {...props}
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-(--dot)" />
      {children}
    </span>
  );
}
