"use client";

import { Button } from "@zion/ui/components/button";
import { Menu, X } from "lucide-react";
import { useRef, type ReactNode } from "react";

/**
 * The workspace navigation on small screens: a button that opens it as a modal sheet. A native
 * <dialog> gives the focus trap, Escape and the backdrop. The children stay mounted while it is
 * closed, so the server-rendered switcher and badges are not fetched again on every open.
 */
export function MobileMenu({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => dialog.current?.close();
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        <Menu className="size-4" aria-hidden />
        Menu
      </Button>
      <dialog
        ref={dialog}
        aria-label="Workspace menu"
        className="m-0 h-dvh max-h-none w-72 max-w-[85vw] border-r border-border bg-surface p-0 text-foreground backdrop:bg-black/60"
        // Following a link, switching organisation or tapping the backdrop closes the sheet.
        onClick={(event) => {
          const target = event.target as HTMLElement;
          if (target === dialog.current || target.closest("a")) close();
        }}
        onChange={(event) => {
          if ((event.target as HTMLElement).tagName === "SELECT") close();
        }}
      >
        <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
          <div className="flex items-center justify-between">
            <span className="px-1 text-lg font-semibold tracking-tight">Zion</span>
            <Button type="button" variant="ghost" size="sm" aria-label="Close menu" onClick={close}>
              <X className="size-4" aria-hidden />
            </Button>
          </div>
          {children}
        </div>
      </dialog>
    </>
  );
}
