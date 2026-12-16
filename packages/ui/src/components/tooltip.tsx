"use client";

import { Tooltip as Primitive } from "radix-ui";
import type * as React from "react";
import { cn } from "../lib/utils";

/** shadcn/ui tooltip on Radix. Wrap the app (or a region) in TooltipProvider once. */
export function TooltipProvider({
  delayDuration = 200,
  ...props
}: React.ComponentProps<typeof Primitive.Provider>) {
  return <Primitive.Provider delayDuration={delayDuration} {...props} />;
}

export const Tooltip = Primitive.Root;
export const TooltipTrigger = Primitive.Trigger;

export function TooltipContent({
  className,
  sideOffset = 6,
  ...props
}: React.ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "z-50 rounded-md border border-border bg-surface-raised px-2 py-1 text-xs text-foreground shadow-elevated",
          className,
        )}
        {...props}
      />
    </Primitive.Portal>
  );
}
