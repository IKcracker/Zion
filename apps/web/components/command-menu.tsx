"use client";

import { cn } from "@zion/ui/lib/utils";
import { Kbd } from "@zion/ui/components/kbd";
import {
  Bell,
  BookOpen,
  CornerDownLeft,
  Database,
  LayoutGrid,
  MessageSquare,
  Search,
  UserRound,
} from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";

const OPEN_EVENT = "zion:command-menu";
import { WORKSPACE_SECTIONS } from "./workspace-nav";

interface Destination {
  label: string;
  group: string;
  href: string;
  icon: typeof Search;
}

/**
 * "Search or jump to…": every workspace destination behind one keyboard shortcut (Ctrl K or ⌘K),
 * filtered as you type. Arrow keys move, Enter opens, Escape closes. A native <dialog> gives the
 * focus trap and returns focus to the trigger; the list follows the ARIA combobox pattern.
 */
export function CommandMenu() {
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listId = useId();

  const destinations = useMemo<Destination[]>(
    () => [
      ...WORKSPACE_SECTIONS.flatMap((section) =>
        section.items.map((item) => ({
          label: item.label,
          group: section.title,
          href: `/w/${orgSlug}${item.href}`,
          icon: item.icon,
        })),
      ),
      { label: "Notifications", group: "Inbox", href: `/w/${orgSlug}/notifications`, icon: Bell },
      {
        label: "Data and privacy",
        group: "Administration",
        href: `/w/${orgSlug}/settings/data`,
        icon: Database,
      },
      {
        label: "Send feedback",
        group: "Help",
        href: `/w/${orgSlug}/feedback`,
        icon: MessageSquare,
      },
      { label: "Your account", group: "Account", href: "/account", icon: UserRound },
      { label: "All workspaces", group: "Account", href: "/workspaces", icon: LayoutGrid },
      { label: "Documentation", group: "Help", href: "/docs", icon: BookOpen },
    ],
    [orgSlug],
  );

  const terms = query.trim().toLowerCase();
  const results = terms
    ? destinations.filter((d) => `${d.label} ${d.group}`.toLowerCase().includes(terms))
    : destinations;
  const active = Math.min(index, Math.max(results.length - 1, 0));

  const go = (href: string) => {
    dialog.current?.close();
    router.push(href);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        const menu = dialog.current;
        if (!menu) return;
        if (menu.open) return menu.close();
        setQuery("");
        setIndex(0);
        menu.showModal();
        input.current?.focus();
      }
    };
    const onOpen = () => {
      const menu = dialog.current;
      if (!menu || menu.open) return;
      setQuery("");
      setIndex(0);
      menu.showModal();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-label="Search or jump to"
      className="mx-auto mt-[12vh] w-[calc(100%-2rem)] max-w-lg overflow-hidden rounded-xl border border-border bg-surface p-0 text-foreground shadow-float backdrop:bg-black/50 backdrop:backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === dialog.current) dialog.current?.close();
      }}
    >
      <div className="flex items-center gap-2 border-b border-border px-4">
        <Search aria-hidden className="size-4 text-muted-foreground" />
        <input
          ref={input}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
          aria-label="Search pages"
          placeholder="Search or jump to…"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setIndex((active + 1) % Math.max(results.length, 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setIndex((active - 1 + results.length) % Math.max(results.length, 1));
            } else if (event.key === "Enter" && results[active]) {
              event.preventDefault();
              go(results[active].href);
            }
          }}
          className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
        <Kbd>Esc</Kbd>
      </div>
      <ul id={listId} role="listbox" aria-label="Pages" className="max-h-80 overflow-y-auto p-2">
        {results.length === 0 && (
          <li className="px-3 py-6 text-center text-sm text-muted-foreground">
            No page matches “{query}”.
          </li>
        )}
        {results.map((item, i) => {
          const Icon = item.icon;
          return (
            <li
              key={item.href}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseMove={() => setIndex(i)}
              onClick={() => go(item.href)}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm",
                i === active ? "bg-muted text-foreground" : "text-muted-foreground",
              )}
            >
              <Icon aria-hidden className="size-4 shrink-0" />
              <span className="flex-1 truncate">{item.label}</span>
              <span className="text-xs text-muted-foreground">{item.group}</span>
              {i === active && (
                <CornerDownLeft aria-hidden className="size-3.5 text-muted-foreground" />
              )}
            </li>
          );
        })}
      </ul>
    </dialog>
  );
}

/** Read after hydration, so the server and the first client render agree ("Ctrl K"). */
function useIsMac() {
  return useSyncExternalStore(
    () => () => {},
    () => /Mac|iPhone|iPad/.test(navigator.platform),
    () => false,
  );
}

/**
 * Opens the command menu. "sidebar" is the full-width search field at the top of the sidebar;
 * "icon" is the compact button for the mobile header and the collapsed sidebar.
 */
export function CommandMenuTrigger({ variant = "sidebar" }: { variant?: "sidebar" | "icon" }) {
  const shortcut = useIsMac() ? "⌘K" : "Ctrl K";
  const open = () => window.dispatchEvent(new Event(OPEN_EVENT));
  if (variant === "icon") {
    return (
      <button
        type="button"
        onClick={open}
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K"
        aria-label="Search or jump to"
        className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <Search aria-hidden className="size-4" />
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={open}
      aria-haspopup="dialog"
      aria-keyshortcuts="Control+K Meta+K"
      className="flex h-8 w-full items-center gap-2 rounded-md border border-border bg-surface px-2 text-[13px] text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
    >
      <Search aria-hidden className="size-3.5" />
      <span className="flex-1 text-left">Search…</span>
      <Kbd>{shortcut}</Kbd>
    </button>
  );
}
