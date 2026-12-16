"use client";

import { cn } from "@zion/ui/lib/utils";
import {
  Activity,
  Bell,
  Bot,
  Bug,
  Building2,
  BookOpen,
  FileText,
  LifeBuoy,
  MessageSquare,
  FolderKanban,
  Gauge,
  LayoutDashboard,
  Plug,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  Workflow,
} from "lucide-react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";

/** Grouped by what people come to do, so eighteen destinations read as five short lists. */
const SECTIONS = [
  { title: null, items: [{ href: "", label: "Dashboard", icon: LayoutDashboard }] },
  {
    title: "Delivery",
    items: [
      { href: "/clients", label: "Clients", icon: Building2 },
      { href: "/projects", label: "Projects", icon: FolderKanban },
      { href: "/tickets", label: "Tickets", icon: LifeBuoy },
      { href: "/debugging", label: "Debugging", icon: Bug },
    ],
  },
  {
    title: "AI",
    items: [
      { href: "/ai", label: "AI workspace", icon: Sparkles },
      { href: "/knowledge", label: "Knowledge", icon: BookOpen },
      { href: "/agents", label: "Agents", icon: Bot },
      { href: "/workflows", label: "Workflows", icon: Workflow },
      { href: "/mcp", label: "MCP", icon: Plug },
    ],
  },
  {
    title: "Oversight",
    items: [
      { href: "/approvals", label: "Approvals", icon: ShieldCheck },
      { href: "/notifications", label: "Notifications", icon: Bell },
      { href: "/reports", label: "Reports", icon: FileText },
      { href: "/usage", label: "Usage", icon: Gauge },
      { href: "/activity", label: "Activity", icon: Activity },
    ],
  },
  {
    title: "Organisation",
    items: [
      { href: "/team", label: "Team", icon: Users },
      { href: "/settings", label: "Settings", icon: Settings },
      { href: "/feedback", label: "Feedback", icon: MessageSquare },
    ],
  },
];

/** How many things wait for a person behind a destination, keyed by its href. */
export type NavBadges = Partial<Record<"/approvals" | "/notifications", number>>;

const BADGE_HINT: Record<keyof NavBadges, string> = {
  "/approvals": "waiting for a decision",
  "/notifications": "unread",
};

/** Reads the slug from the URL on the client, so the shell needs no server data to render. */
export function WorkspaceNav({ badges = {} }: { badges?: NavBadges }) {
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const pathname = usePathname();
  const base = `/w/${orgSlug}`;
  return (
    <nav aria-label="Workspace" className="grid gap-4">
      {SECTIONS.map((section) => (
        <div key={section.title ?? "home"} className="grid gap-0.5">
          {section.title && (
            <p className="px-3 pb-1 text-xs font-medium tracking-wide text-muted-foreground/80 uppercase">
              {section.title}
            </p>
          )}
          {section.items.map(({ href, label, icon: Icon }) => {
            const target = base + href;
            const active =
              href === ""
                ? pathname === base
                : pathname === target || pathname.startsWith(`${target}/`);
            const count = badges[href as keyof NavBadges] ?? 0;
            return (
              <Link
                key={label}
                href={target}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2 rounded-md px-3 py-1.5 text-sm whitespace-nowrap transition-colors",
                  active
                    ? "bg-primary/10 font-medium text-primary"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {count > 0 && (
                  <span className="rounded-full bg-primary px-1.5 text-xs leading-5 font-medium text-primary-foreground tabular-nums">
                    {count > 99 ? "99+" : count}
                    <span className="sr-only"> {BADGE_HINT[href as keyof NavBadges]}</span>
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
