"use client";

import { Popover as Primitive } from "radix-ui";
import type * as React from "react";
import { cn } from "../lib/utils";

/** shadcn/ui popover on Radix: focus trap, Escape, outside click, focus return, collision handling. */
export const Popover = Primitive.Root;
export const PopoverTrigger = Primitive.Trigger;
export const PopoverAnchor = Primitive.Anchor;
export const PopoverClose = Primitive.Close;

export function PopoverContent({
  className,
  align = "start",
  sideOffset = 6,
  ...props
}: React.ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "z-50 w-72 rounded-lg border border-border bg-surface-raised text-foreground shadow-elevated outline-none",
          className,
        )}
        {...props}
      />
    </Primitive.Portal>
  );
}
