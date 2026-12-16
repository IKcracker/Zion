"use client";

import { Kbd } from "@zion/ui/components/kbd";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@zion/ui/components/tooltip";
import { cn } from "@zion/ui/lib/utils";
import { BookOpen, MessageSquare, PanelLeft } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { CommandMenuTrigger } from "./command-menu";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";

const STORAGE_KEY = "zion.sidebar.collapsed";
const CHANGE_EVENT = "zion:sidebar";

interface SidebarState {
  collapsed: boolean;
  toggle: () => void;
}

const SidebarContext = createContext<SidebarState>({ collapsed: false, toggle: () => {} });

/** Whether the desktop sidebar is collapsed to icons, and a way to flip it. */
export function useSidebar() {
  return useContext(SidebarContext);
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * Holds the sidebar's collapsed state. It is a personal preference, so it lives in this browser
 * (localStorage) rather than on the server; the server renders the expanded sidebar. Ctrl B or ⌘B
 * toggles it, as in most editors.
 */
export function SidebarProvider({ children }: { children: ReactNode }) {
  const collapsed = useSyncExternalStore(
    subscribe,
    () => window.localStorage.getItem(STORAGE_KEY) === "1",
    () => false,
  );
  const toggle = useCallback(() => {
    window.localStorage.setItem(STORAGE_KEY, collapsed ? "0" : "1");
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, [collapsed]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "b") {
        const target = event.target as HTMLElement | null;
        // Leave Ctrl B to text fields (bold in rich editors).
        if (target?.closest("input, textarea, [contenteditable='true']")) return;
        event.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  const value = useMemo(() => ({ collapsed, toggle }), [collapsed, toggle]);
  return (
    <SidebarContext value={value}>
      <TooltipProvider>{children}</TooltipProvider>
    </SidebarContext>
  );
}

/** The desktop sidebar frame. Children read `group-data-[collapsed=true]/sidebar:` to adapt. */
export function Sidebar({ children }: { children: ReactNode }) {
  const { collapsed } = useSidebar();
  return (
    <aside
      data-collapsed={collapsed}
      aria-label="Sidebar"
      className={cn(
        "group/sidebar sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border bg-sidebar transition-[width] duration-200 ease-out md:flex",
        collapsed ? "w-[3.25rem]" : "w-60",
      )}
    >
      {children}
    </aside>
  );
}

/** The header button that collapses or expands the desktop sidebar. */
export function SidebarToggle() {
  const { collapsed, toggle } = useSidebar();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={toggle}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-keyshortcuts="Control+B Meta+B"
          className="hidden size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:inline-flex"
        >
          <PanelLeft aria-hidden className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="flex items-center gap-2">
        {collapsed ? "Expand sidebar" : "Collapse sidebar"}
        <Kbd>Ctrl B</Kbd>
      </TooltipContent>
    </Tooltip>
  );
}

/** Forces the expanded layout for its children (the mobile sheet). */
export function SidebarExpanded({ children }: { children: ReactNode }) {
  const { toggle } = useSidebar();
  const value = useMemo(() => ({ collapsed: false, toggle }), [toggle]);
  return <SidebarContext value={value}>{children}</SidebarContext>;
}

/** The search field at the top of the sidebar; an icon when the sidebar is collapsed. */
export function SidebarSearch() {
  const { collapsed } = useSidebar();
  return collapsed ? (
    <div className="flex justify-center">
      <CommandMenuTrigger variant="icon" />
    </div>
  ) : (
    <CommandMenuTrigger />
  );
}

/** Help and feedback, in the same place on every page (WCAG 3.2.6). */
export function SidebarFooter() {
  const { collapsed } = useSidebar();
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const links = [
    { href: "/docs", label: "Help and documentation", icon: BookOpen },
    { href: `/w/${orgSlug}/feedback`, label: "Send feedback", icon: MessageSquare },
  ];
  return (
    <div className="grid gap-px border-t border-border p-2">
      {links.map(({ href, label, icon: Icon }) => {
        const link = (
          <Link
            key={href}
            href={href}
            aria-label={collapsed ? label : undefined}
            className={cn(
              "flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground",
              collapsed && "justify-center px-0",
            )}
          >
            <Icon aria-hidden className="size-4 shrink-0" />
            {!collapsed && <span className="truncate">{label}</span>}
          </Link>
        );
        return collapsed ? (
          <Tooltip key={href}>
            <TooltipTrigger asChild>{link}</TooltipTrigger>
            <TooltipContent side="right">{label}</TooltipContent>
          </Tooltip>
        ) : (
          link
        );
      })}
    </div>
  );
}
