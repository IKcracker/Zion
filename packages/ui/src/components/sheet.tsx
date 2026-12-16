"use client";

import { Dialog as Primitive } from "radix-ui";
import type * as React from "react";
import { cn } from "../lib/utils";

/**
 * shadcn/ui sheet: a Radix dialog that slides in from an edge. Unlike a native modal <dialog>, it
 * lets Radix menus and tooltips opened inside it stack above it.
 */
export const Sheet = Primitive.Root;
export const SheetTrigger = Primitive.Trigger;
export const SheetClose = Primitive.Close;

export function SheetContent({
  className,
  children,
  title,
  ...props
}: React.ComponentProps<typeof Primitive.Content> & { title: string }) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay className="fixed inset-0 z-50 bg-black/60" />
      <Primitive.Content
        aria-describedby={undefined}
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex h-dvh w-72 max-w-[85vw] flex-col border-r border-border bg-sidebar text-foreground shadow-float outline-none",
          className,
        )}
        {...props}
      >
        <Primitive.Title className="sr-only">{title}</Primitive.Title>
        {children}
      </Primitive.Content>
    </Primitive.Portal>
  );
}
