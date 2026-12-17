"use client";

import { Tooltip, TooltipContent, TooltipTrigger } from "@zion/ui/components/tooltip";
import { cn } from "@zion/ui/lib/utils";
import {
  Activity,
  BookOpen,
  Bot,
  Bug,
  Building2,
  ChevronDown,
  ChevronRight,
  CreditCard,
  FileText,
  FolderKanban,
  Gauge,
  LayoutDashboard,
  LifeBuoy,
  Plug,
  Puzzle,
  ScrollText,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useSidebar } from "./sidebar";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** What one record of this destination is called, for the breadcrumb on its detail pages. */
  singular?: string;
}

export interface NavSection {
  title: string;
  items: NavItem[];
}

/**
 * The workspace navigation (docs/UI_UX_SPECIFICATION.md §3). Only destinations that exist are
 * listed; Tasks, Repositories and Security join their groups when they are built.
 */
export const WORKSPACE_SECTIONS: NavSection[] = [
  {
    title: "Workspace",
    items: [
      { href: "", label: "Overview", icon: LayoutDashboard },
      { href: "/clients", label: "Clients", icon: Building2, singular: "Client" },
      { href: "/projects", label: "Projects", icon: FolderKanban, singular: "Project" },
    ],
  },
  {
    title: "AI Operations",
    items: [
      { href: "/ai", label: "AI Workspace", icon: Sparkles, singular: "Conversation" },
      { href: "/agents", label: "AI Agents", icon: Bot, singular: "Agent" },
      { href: "/mcp", label: "MCP Manager", icon: Plug, singular: "Connection" },
      { href: "/settings/integrations", label: "Integrations", icon: Puzzle },
      { href: "/knowledge", label: "Knowledge Base", icon: BookOpen, singular: "Collection" },
    ],
  },
  {
    title: "Development and Support",
    items: [
      { href: "/tickets", label: "Support Tickets", icon: LifeBuoy, singular: "Ticket" },
      { href: "/debugging", label: "Debugging Centre", icon: Bug },
      { href: "/workflows", label: "Workflows", icon: Workflow, singular: "Workflow" },
      { href: "/approvals", label: "Approvals", icon: ShieldCheck },
    ],
  },
  {
    title: "Monitoring",
    items: [
      { href: "/reports", label: "Reports", icon: FileText, singular: "Report" },
      { href: "/usage", label: "AI Usage", icon: Gauge },
      { href: "/agent-runs", label: "Execution Logs", icon: ScrollText, singular: "Agent run" },
      { href: "/activity", label: "Activity", icon: Activity },
    ],
  },
  {
    title: "Administration",
    items: [
      { href: "/team", label: "Team", icon: Users },
      { href: "/settings", label: "Settings", icon: Settings },
      { href: "/settings/billing", label: "Billing", icon: CreditCard },
    ],
  },
];

/** Detail routes that live outside their list's path, mapped to the list they belong to. */
const ALIASES: Record<string, { href: string; singular: string }> = {
  "/investigations": { href: "/debugging", singular: "Investigation" },
  "/workflow-runs": { href: "/workflows", singular: "Workflow run" },
  "/knowledge/documents": { href: "/knowledge", singular: "Document" },
};

const FIXED_PAGES: Record<string, string> = { access: "Access tokens", settings: "Settings" };

/** How many things wait for a person behind a destination, keyed by its href. */
export type NavBadges = Partial<Record<"/approvals", number>>;

interface Location {
  section: NavSection;
  item: NavItem;
  nested: boolean;
  leaf?: string;
}

/**
 * The destination the URL is in: the longest matching href wins, so /settings/billing is Billing,
 * not Settings. Detail routes outside their list's path resolve through ALIASES.
 */
export function locate(pathname: string, base: string): Location | null {
  const rest = pathname.slice(base.length);
  const alias = Object.entries(ALIASES).find(([prefix]) => rest.startsWith(`${prefix}/`));
  if (alias) {
    const [, { href, singular }] = alias;
    for (const section of WORKSPACE_SECTIONS) {
      const item = section.items.find((i) => i.href === href);
      if (item) return { section, item, nested: true, leaf: singular };
    }
  }
  let best: Location | null = null;
  let bestLength = -1;
  for (const section of WORKSPACE_SECTIONS) {
    for (const item of section.items) {
      const target = base + item.href;
      const match =
        item.href === ""
          ? pathname === base
          : pathname === target || pathname.startsWith(`${target}/`);
      if (match && item.href.length > bestLength) {
        best = { section, item, nested: pathname !== target };
        bestLength = item.href.length;
      }
    }
  }
  return best;
}

/** Reads the slug from the URL on the client, so the shell needs no server data to render. */
export function WorkspaceNav({ badges = {} }: { badges?: NavBadges }) {
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const pathname = usePathname();
  const { collapsed } = useSidebar();
  const base = `/w/${orgSlug}`;
  const here = locate(pathname, base);
  return (
    <nav aria-label="Workspace" className="grid gap-3">
      {WORKSPACE_SECTIONS.map((section) => (
        <NavGroup key={section.title} title={section.title} collapsed={collapsed}>
          {section.items.map((item) => (
            <NavLink
              key={item.href}
              item={item}
              href={base + item.href}
              active={here?.item === item}
              count={badges[item.href as keyof NavBadges] ?? 0}
              collapsed={collapsed}
            />
          ))}
        </NavGroup>
      ))}
    </nav>
  );
}

/** A titled group that can be folded away; folding lasts for the visit and is not saved. */
function NavGroup({
  title,
  collapsed,
  children,
}: {
  title: string;
  collapsed: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  if (collapsed) {
    return (
      <div role="group" aria-label={title} className="grid gap-px">
        {children}
      </div>
    );
  }
  return (
    <div role="group" aria-label={title} className="grid gap-px">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="group/title flex h-6 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <span className="truncate">{title}</span>
        <ChevronDown
          aria-hidden
          className={cn(
            "size-3 transition-[opacity,rotate]",
            open
              ? "opacity-0 group-hover/title:opacity-100 group-focus-visible/title:opacity-100"
              : "-rotate-90",
          )}
        />
      </button>
      {open && children}
    </div>
  );
}

function NavLink({
  item,
  href,
  active,
  count,
  collapsed,
}: {
  item: NavItem;
  href: string;
  active: boolean;
  count: number;
  collapsed: boolean;
}) {
  const Icon = item.icon;
  const link = (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      aria-label={
        collapsed ? (count > 0 ? `${item.label}, ${count} waiting` : item.label) : undefined
      }
      data-touch-target
      className={cn(
        "group/nav relative flex h-7.5 items-center gap-2.5 rounded-md px-2 text-[13px] whitespace-nowrap transition-colors",
        collapsed && "justify-center px-0",
        active
          ? "bg-muted font-medium text-foreground"
          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          "size-4 shrink-0",
          active ? "text-primary" : "text-muted-foreground group-hover/nav:text-foreground",
        )}
      />
      {!collapsed && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
      {count > 0 &&
        (collapsed ? (
          <span aria-hidden className="absolute top-1.5 right-2 size-1.5 rounded-full bg-primary" />
        ) : (
          <span className="rounded bg-primary/15 px-1.5 text-[11px] leading-5 font-medium text-primary tabular-nums">
            {count > 99 ? "99+" : count}
            <span className="sr-only"> waiting</span>
          </span>
        ))}
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{item.label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The header breadcrumb: group, page and, on a detail page, a link back to its list, so "back"
 * never depends on browser history.
 */
export function WorkspaceBreadcrumbs() {
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const pathname = usePathname();
  const base = `/w/${orgSlug}`;
  const here = locate(pathname, base);
  if (!here) return null;
  const { section, item, nested } = here;
  // A record's own sub-pages (/projects/:id/knowledge) add one more step.
  const sub = here.leaf
    ? []
    : pathname
        .slice((base + item.href).length)
        .split("/")
        .filter(Boolean);
  // Fixed pages under a list (/mcp/new, /mcp/access, /ai/settings) are not records.
  const leaf =
    here.leaf ??
    (sub[0] === "new"
      ? `New ${(item.singular ?? "item").toLowerCase()}`
      : sub[0] && FIXED_PAGES[sub[0]]) ??
    item.singular ??
    "Details";
  const subPage = sub.length > 1 ? sub.at(-1) : undefined;
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-[13px]">
        <li className="hidden text-muted-foreground lg:block">{section.title}</li>
        <li aria-hidden className="hidden text-muted-foreground lg:block">
          <ChevronRight className="size-3.5" />
        </li>
        <li className="min-w-0 truncate">
          {nested ? (
            <Link
              href={base + item.href}
              className="rounded-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              {item.label}
            </Link>
          ) : (
            <span aria-current="page" className="font-medium">
              {item.label}
            </span>
          )}
        </li>
        {nested && (
          <>
            <li aria-hidden className="text-muted-foreground">
              <ChevronRight className="size-3.5" />
            </li>
            <li
              aria-current={subPage ? undefined : "page"}
              className={cn("min-w-0 truncate", subPage ? "text-muted-foreground" : "font-medium")}
            >
              {leaf}
            </li>
          </>
        )}
        {subPage && (
          <>
            <li aria-hidden className="text-muted-foreground">
              <ChevronRight className="size-3.5" />
            </li>
            <li aria-current="page" className="truncate font-medium capitalize">
              {subPage.replace(/-/g, " ")}
            </li>
          </>
        )}
      </ol>
    </nav>
  );
}
