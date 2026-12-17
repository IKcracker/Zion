"use client";

import { cn } from "@zion/ui/lib/utils";
import { MessageSquare, PanelRight, Plus, Search } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore, type ReactNode } from "react";

const CONTEXT_KEY = "zion.ai.context.hidden";
const CONTEXT_EVENT = "zion:ai-context";

function subscribe(onChange: () => void) {
  window.addEventListener(CONTEXT_EVENT, onChange);
  return () => window.removeEventListener(CONTEXT_EVENT, onChange);
}

/**
 * The AI Workspace frame (docs/UI_UX_SPECIFICATION.md §6): conversation history on the left, the
 * conversation in the centre and the context panel on the right. It fills the area under the
 * header, and each column scrolls on its own. Hiding the context panel is remembered per browser.
 */
export function AiWorkspaceFrame({
  rail,
  context,
  heading,
  children,
}: {
  rail: ReactNode;
  context: ReactNode;
  heading: ReactNode;
  children: ReactNode;
}) {
  const hidden = useSyncExternalStore(
    subscribe,
    () => window.localStorage.getItem(CONTEXT_KEY) === "1",
    () => false,
  );
  const toggle = () => {
    window.localStorage.setItem(CONTEXT_KEY, hidden ? "0" : "1");
    window.dispatchEvent(new Event(CONTEXT_EVENT));
  };
  return (
    <div
      data-fullbleed
      className={cn(
        "grid h-[calc(100dvh-3rem)] min-h-0 lg:grid-cols-[16rem_minmax(0,1fr)]",
        !hidden && "xl:grid-cols-[16rem_minmax(0,1fr)_20rem]",
      )}
    >
      <aside
        aria-label="Conversations"
        className="hidden min-h-0 flex-col border-r border-border bg-sidebar/60 lg:flex"
      >
        {rail}
      </aside>
      <div className="flex min-h-0 min-w-0 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
          <div className="min-w-0 flex-1">{heading}</div>
          <button
            type="button"
            onClick={toggle}
            aria-pressed={!hidden}
            aria-label={hidden ? "Show context panel" : "Hide context panel"}
            className="hidden size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground xl:inline-flex"
          >
            <PanelRight aria-hidden className="size-4" />
          </button>
        </div>
        <div className="relative min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 pt-6 md:px-6">
            {children}
          </div>
        </div>
      </div>
      {!hidden && (
        <aside
          aria-label="Conversation context"
          className="relative hidden min-h-0 overflow-y-auto border-l border-border bg-sidebar/60 xl:block"
        >
          {context}
        </aside>
      )}
    </div>
  );
}

export interface RailConversation {
  id: string;
  title: string;
  projectCode: string;
  lastMessageAt: string | null;
  createdAt: string;
}

/** Conversation history with a quick filter; the open conversation is highlighted. */
export function ConversationRail({
  orgSlug,
  conversations,
}: {
  orgSlug: string;
  conversations: RailConversation[];
}) {
  const pathname = usePathname();
  const [query, setQuery] = useState("");
  const terms = query.trim().toLowerCase();
  const shown = terms
    ? conversations.filter((c) => `${c.title} ${c.projectCode}`.toLowerCase().includes(terms))
    : conversations;
  return (
    <>
      <div className="grid gap-2 border-b border-border p-2">
        <Link
          href={`/w/${orgSlug}/ai#new`}
          className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] font-medium transition-colors hover:bg-muted"
        >
          <Plus aria-hidden className="size-4 text-primary" />
          New conversation
        </Link>
        <label className="relative">
          <span className="sr-only">Search conversations</span>
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search…"
            className="h-8 w-full rounded-md border border-border bg-surface pr-2 pl-7 text-[13px] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
          />
        </label>
      </div>
      <nav
        aria-label="Conversation history"
        className="relative min-h-0 flex-1 overflow-y-auto p-2"
      >
        <p className="px-2 pb-1 text-xs font-medium text-muted-foreground">Recent</p>
        {shown.length === 0 ? (
          <p className="px-2 py-4 text-[13px] text-muted-foreground">
            {terms ? "No conversation matches." : "No conversations yet."}
          </p>
        ) : (
          <ul className="grid gap-px">
            {shown.map((c) => {
              const href = `/w/${orgSlug}/ai/${c.id}`;
              const active = pathname === href;
              return (
                <li key={c.id}>
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex h-8 items-center gap-2 rounded-md px-2 text-[13px] transition-colors",
                      active
                        ? "bg-muted font-medium text-foreground"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    <MessageSquare aria-hidden className="size-3.5 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{c.title}</span>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {c.projectCode}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </nav>
    </>
  );
}
