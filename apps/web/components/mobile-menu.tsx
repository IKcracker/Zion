"use client";

import { Sheet, SheetClose, SheetContent, SheetTrigger } from "@zion/ui/components/sheet";
import { Menu, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Logo } from "./logo";
import { SidebarExpanded } from "./sidebar";

/**
 * The workspace navigation on small screens, as a sheet from the left. Following a link closes it.
 * The sidebar always shows expanded here, whatever the desktop preference.
 */
export function MobileMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        aria-label="Open menu"
        className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:hidden"
      >
        <Menu aria-hidden className="size-4" />
      </SheetTrigger>
      <SheetContent
        title="Workspace menu"
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("a")) setOpen(false);
        }}
      >
        <div className="flex h-12 items-center justify-between border-b border-border px-3">
          <Logo className="px-1" />
          <SheetClose
            aria-label="Close menu"
            className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X aria-hidden className="size-4" />
          </SheetClose>
        </div>
        <div className="flex flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-2">
          <SidebarExpanded>{children}</SidebarExpanded>
        </div>
      </SheetContent>
    </Sheet>
  );
}
