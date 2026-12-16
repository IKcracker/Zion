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

const ITEMS = [
  { href: "", label: "Dashboard", icon: LayoutDashboard },
  { href: "/clients", label: "Clients", icon: Building2 },
  { href: "/projects", label: "Projects", icon: FolderKanban },
  { href: "/ai", label: "AI workspace", icon: Sparkles },
  { href: "/knowledge", label: "Knowledge", icon: BookOpen },
  { href: "/tickets", label: "Tickets", icon: LifeBuoy },
  { href: "/debugging", label: "Debugging", icon: Bug },
  { href: "/agents", label: "Agents", icon: Bot },
  { href: "/workflows", label: "Workflows", icon: Workflow },
  { href: "/mcp", label: "MCP", icon: Plug },
  { href: "/approvals", label: "Approvals", icon: ShieldCheck },
  { href: "/notifications", label: "Notifications", icon: Bell },
  { href: "/reports", label: "Reports", icon: FileText },
  { href: "/usage", label: "Usage", icon: Gauge },
  { href: "/team", label: "Team", icon: Users },
  { href: "/activity", label: "Activity", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
  { href: "/feedback", label: "Feedback", icon: MessageSquare },
];

/** Reads the slug from the URL on the client, so the shell needs no server data to render. */
export function WorkspaceNav({
  orientation = "vertical",
}: {
  orientation?: "vertical" | "horizontal";
}) {
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const pathname = usePathname();
  const base = `/w/${orgSlug}`;
  return (
    <nav
      aria-label="Workspace"
      className={cn(orientation === "vertical" ? "grid gap-0.5" : "flex gap-1 overflow-x-auto")}
    >
      {ITEMS.map(({ href, label, icon: Icon }) => {
        const target = base + href;
        const active = href === "" ? pathname === base : pathname.startsWith(target);
        return (
          <Link
            key={label}
            href={target}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-2 rounded-md px-3 py-2 text-sm whitespace-nowrap transition-colors",
              active
                ? "bg-primary/10 font-medium text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-4" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
