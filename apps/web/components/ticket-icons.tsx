import { cn } from "@zion/ui/lib/utils";
import {
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  Clock,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { label } from "@/lib/format";
import type { Ticket, TicketStatus } from "@/lib/types";

const STATUS_ICON: Record<TicketStatus, { icon: LucideIcon; className: string }> = {
  open: { icon: Circle, className: "text-primary" },
  investigating: { icon: Sparkles, className: "text-primary" },
  awaiting_review: { icon: CircleDot, className: "text-warning" },
  awaiting_customer: { icon: Clock, className: "text-muted-foreground" },
  in_progress: { icon: CircleDashed, className: "text-primary" },
  resolved: { icon: CircleCheck, className: "text-success" },
  closed: { icon: CircleCheck, className: "text-faint" },
};

/** A ticket's status as an icon (Linear-style). The name is always available to screen readers. */
export function TicketStatusIcon({
  status,
  className,
}: {
  status: TicketStatus;
  className?: string;
}) {
  const { icon: Icon, className: tone } = STATUS_ICON[status] ?? STATUS_ICON.open;
  return (
    <span className="inline-flex shrink-0" title={label(status)}>
      <Icon aria-hidden className={cn("size-4", tone, className)} />
      <span className="sr-only">{label(status)}</span>
    </span>
  );
}

const BARS: Record<Ticket["priority"], number> = { low: 1, medium: 2, high: 3, urgent: 3 };

/**
 * Priority as signal bars; urgent is a filled red square with an exclamation mark, so the most
 * important case does not rely on colour alone.
 */
export function PriorityIcon({
  priority,
  className,
}: {
  priority: Ticket["priority"];
  className?: string;
}) {
  const name = `${label(priority)} priority`;
  if (priority === "urgent") {
    return (
      <span
        title={name}
        className={cn(
          "inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-destructive text-[10px] leading-none font-bold text-white",
          className,
        )}
      >
        <span aria-hidden>!</span>
        <span className="sr-only">{name}</span>
      </span>
    );
  }
  const filled = BARS[priority] ?? 1;
  return (
    <span
      title={name}
      className={cn("inline-flex size-4 shrink-0 items-end gap-px p-px", className)}
    >
      {[1, 2, 3].map((bar) => (
        <span
          key={bar}
          aria-hidden
          className={cn(
            "w-[3px] rounded-[1px]",
            bar <= filled ? "bg-foreground/80" : "bg-border-strong",
          )}
          style={{ height: `${bar * 4 + 1}px` }}
        />
      ))}
      <span className="sr-only">{name}</span>
    </span>
  );
}

/** A round initials avatar for people in threads and lists. */
export function Avatar({
  initials,
  tone = "neutral",
  className,
}: {
  initials: string;
  tone?: "neutral" | "brand" | "ai";
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
        tone === "brand" && "bg-brand text-white",
        tone === "ai" && "bg-brand/15 text-primary",
        tone === "neutral" && "bg-muted text-muted-foreground",
        className,
      )}
    >
      {initials}
    </span>
  );
}
