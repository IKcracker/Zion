"use client";

import { Kbd } from "@zion/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@zion/ui/components/tooltip";
import { cn } from "@zion/ui/lib/utils";
import { Inbox, Plus, Search, Settings2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { PriorityIcon, TicketStatusIcon } from "@/components/ticket-icons";
import { formatRelative, initialsOf, SOURCE_LABEL } from "@/lib/format";
import type { Ticket } from "@/lib/types";

export type InboxTicket = Pick<
  Ticket,
  | "id"
  | "number"
  | "subject"
  | "status"
  | "priority"
  | "source"
  | "projectId"
  | "projectCode"
  | "clientName"
  | "reporterName"
  | "reporterEmail"
  | "assignedTo"
  | "assigneeName"
  | "createdAt"
  | "pendingReplies"
>;

type View = "open" | "mine" | "triage" | "all";

const CLOSED = new Set(["resolved", "closed"]);
const PRIORITY_ORDER = ["urgent", "high", "medium", "low"] as const;

function inView(t: InboxTicket, view: View, meId: string) {
  if (view === "all") return true;
  if (view === "triage") return !t.projectId;
  if (CLOSED.has(t.status)) return false;
  return view === "mine" ? t.assignedTo === meId : true;
}

/**
 * The Support Desk's left panel (docs/UI_UX_SPECIFICATION.md §7): the ticket list with views,
 * filters and search. Filtering happens in the browser over the tickets the API already scoped to
 * the viewer; the open ticket is highlighted, and j / k move through the filtered list.
 */
export function TicketInbox({
  orgSlug,
  tickets,
  meId,
  canTriage,
  canCreate,
  canAdmin,
  initialProject = "",
}: {
  orgSlug: string;
  tickets: InboxTicket[];
  meId: string;
  canTriage: boolean;
  canCreate: boolean;
  canAdmin: boolean;
  /** The header's project code (D-075): the project filter starts there and stays changeable. */
  initialProject?: string;
}) {
  const base = `/w/${orgSlug}/tickets`;
  const router = useRouter();
  const { ticketId } = useParams<{ ticketId?: string }>();
  const requested = useSearchParams().get("view");
  const [view, setView] = useState<View>(
    requested === "triage" && canTriage ? "triage" : requested === "all" ? "all" : "open",
  );
  const [query, setQuery] = useState("");
  const [priority, setPriority] = useState("");
  const [project, setProject] = useState(initialProject);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const views: { key: View; label: string }[] = [
    { key: "open", label: "Open" },
    { key: "mine", label: "Mine" },
    ...(canTriage ? [{ key: "triage" as const, label: "No project" }] : []),
    { key: "all", label: "All" },
  ];
  const projects = useMemo(
    () => [...new Set(tickets.map((t) => t.projectCode).filter((c): c is string => !!c))].sort(),
    [tickets],
  );
  const terms = query.trim().toLowerCase();
  const shown = tickets.filter(
    (t) =>
      inView(t, view, meId) &&
      (!priority || t.priority === priority) &&
      (!project || t.projectCode === project) &&
      (!terms ||
        `#${t.number} ${t.subject} ${t.reporterName ?? ""} ${t.reporterEmail ?? ""} ${t.clientName ?? ""} ${t.projectCode ?? ""}`
          .toLowerCase()
          .includes(terms)),
  );

  // j / k move to the next or previous ticket in the filtered list; / focuses the search.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        target?.closest("input, textarea, select, [contenteditable='true'], dialog")
      )
        return;
      if (event.key === "/") {
        event.preventDefault();
        search.current?.focus();
        return;
      }
      if (event.key !== "j" && event.key !== "k") return;
      if (shown.length === 0) return;
      event.preventDefault();
      const at = shown.findIndex((t) => t.id === ticketId);
      const next =
        at < 0 ? 0 : Math.min(shown.length - 1, Math.max(0, at + (event.key === "j" ? 1 : -1)));
      const target_ = shown[next];
      if (target_ && target_.id !== ticketId) router.push(`${base}/${target_.id}`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, ticketId, router, base]);

  // Keep the open ticket in view when it changes (keyboard navigation, deep links).
  useEffect(() => {
    list.current?.querySelector("[aria-current='page']")?.scrollIntoView({ block: "nearest" });
  }, [ticketId]);

  const counts = Object.fromEntries(
    views.map((v) => [v.key, tickets.filter((t) => inView(t, v.key, meId)).length]),
  );
  const selectClass =
    "h-7 min-w-0 flex-1 rounded-md border border-border bg-surface px-2 text-xs text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30";

  return (
    <>
      <div className="grid gap-2 border-b border-border p-3">
        <div className="flex h-7 items-center gap-1">
          <h1 className="flex-1 text-sm font-semibold">Support</h1>
          {canAdmin && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href={`/w/${orgSlug}/settings/integrations`}
                  className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <Settings2 aria-hidden className="size-4" />
                  <span className="sr-only">Ticket integrations</span>
                </Link>
              </TooltipTrigger>
              <TooltipContent>Ticket integrations</TooltipContent>
            </Tooltip>
          )}
          {canCreate && (
            <Link
              href={`${base}/new`}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-brand px-2 text-xs font-medium text-white transition-colors hover:bg-brand/90"
            >
              <Plus aria-hidden className="size-3.5" />
              New ticket
            </Link>
          )}
        </div>
        <label className="relative">
          <span className="sr-only">Search tickets</span>
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search tickets…"
            className="h-8 w-full rounded-md border border-border bg-surface pr-8 pl-7 text-[13px] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
          />
          <Kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2">/</Kbd>
        </label>
        <div
          role="group"
          aria-label="Ticket views"
          className="flex gap-0.5 rounded-lg border border-border bg-surface p-0.5"
        >
          {views.map((v) => (
            <button
              key={v.key}
              type="button"
              aria-pressed={view === v.key}
              onClick={() => setView(v.key)}
              className={cn(
                "inline-flex h-6 flex-1 items-center justify-center gap-1 rounded-md px-1.5 text-xs whitespace-nowrap transition-colors",
                view === v.key
                  ? "bg-muted font-medium text-foreground shadow-card"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {v.label}
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {counts[v.key]}
              </span>
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <select
            aria-label="Filter by priority"
            value={priority}
            onChange={(event) => setPriority(event.target.value)}
            className={selectClass}
          >
            <option value="">Any priority</option>
            {PRIORITY_ORDER.map((p) => (
              <option key={p} value={p}>
                {p[0]!.toUpperCase() + p.slice(1)}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by project"
            value={project}
            onChange={(event) => setProject(event.target.value)}
            className={selectClass}
          >
            <option value="">Any project</option>
            {projects.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </div>
      </div>

      <nav aria-label="Tickets" className="relative min-h-0 flex-1 overflow-y-auto">
        {shown.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
            <span className="flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Inbox aria-hidden className="size-4" />
            </span>
            <p className="text-[13px] font-medium">
              {terms || priority || project
                ? "No ticket matches"
                : view === "mine"
                  ? "Nothing assigned to you"
                  : view === "triage"
                    ? "Nothing waiting for a project"
                    : "Inbox zero"}
            </p>
            <p className="text-xs text-muted-foreground">
              {terms || priority || project
                ? "Clear the search or filters to see more."
                : view === "triage"
                  ? "Tickets that no routing rule matched wait here for a project."
                  : "New tickets from integrations and your team arrive here."}
            </p>
          </div>
        ) : (
          <ul ref={list}>
            {shown.map((t) => {
              const active = t.id === ticketId;
              const who =
                t.reporterName || t.reporterEmail || t.clientName || SOURCE_LABEL[t.source];
              return (
                <li key={t.id}>
                  <Link
                    href={`${base}/${t.id}`}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "relative grid grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 border-b border-border/60 px-3 py-2.5 transition-colors",
                      active ? "bg-muted" : "hover:bg-muted/50",
                    )}
                  >
                    {active && (
                      <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-primary" />
                    )}
                    <PriorityIcon priority={t.priority} />
                    <span
                      className={cn(
                        "truncate text-[13px]",
                        CLOSED.has(t.status) ? "text-muted-foreground" : "font-medium",
                      )}
                    >
                      {t.subject}
                    </span>
                    <time
                      dateTime={t.createdAt}
                      suppressHydrationWarning
                      className="text-xs text-muted-foreground tabular-nums"
                    >
                      {formatRelative(t.createdAt)}
                    </time>
                    <TicketStatusIcon status={t.status} />
                    <span className="truncate text-xs text-muted-foreground">
                      <span className="font-mono">#{t.number}</span> · {who}
                      {t.projectCode ? ` · ${t.projectCode}` : " · No project"}
                    </span>
                    <span className="flex items-center gap-1.5">
                      {(t.pendingReplies ?? 0) > 0 && (
                        <span className="inline-flex h-4.5 items-center rounded-sm bg-warning/15 px-1 text-[10px] font-medium text-warning">
                          Approval
                        </span>
                      )}
                      {t.assigneeName && (
                        <span
                          title={`Assigned to ${t.assigneeName}`}
                          className="inline-flex size-4.5 items-center justify-center rounded-full bg-muted text-[9px] font-semibold text-muted-foreground ring-1 ring-border"
                        >
                          <span aria-hidden>{initialsOf(t.assigneeName)}</span>
                          <span className="sr-only">Assigned to {t.assigneeName}</span>
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </nav>
      <p className="hidden items-center gap-1.5 border-t border-border px-3 py-2 text-[11px] text-muted-foreground lg:flex">
        <Kbd>j</Kbd>
        <Kbd>k</Kbd> to move <span aria-hidden>·</span> <Kbd>/</Kbd> to search
      </p>
    </>
  );
}
