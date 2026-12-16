"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@zion/ui/components/dropdown-menu";
import { cn } from "@zion/ui/lib/utils";
import { Check, ChevronsUpDown, LayoutGrid, Settings } from "lucide-react";
import Link from "next/link";
import { useSidebar } from "./sidebar";

/** The organisation's initial on a brand square: the workspace's mark until logos are uploaded. */
export function OrgMark({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-md bg-brand text-[11px] font-semibold text-brand-foreground",
        className,
      )}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

/**
 * The organisation switcher at the top of the sidebar (a Radix menu: arrow keys, typeahead and
 * focus return come with it). Each organisation is a link, so switching is plain navigation.
 */
export function OrgSwitcher({
  current,
  organisations,
}: {
  current: string;
  organisations: { slug: string; name: string }[];
}) {
  const { collapsed } = useSidebar();
  const active = organisations.find((org) => org.slug === current);
  const name = active?.name ?? "Workspace";
  return (
    <DropdownMenu>
      {/* No aria-label: the visible name is the button's name, so speech input can use it. */}
      <DropdownMenuTrigger
        className={cn(
          "flex h-9 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm transition-colors hover:bg-muted data-[state=open]:bg-muted",
          collapsed && "justify-center px-0",
        )}
      >
        <OrgMark name={name} />
        {collapsed && <span className="sr-only">{name}</span>}
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
            <ChevronsUpDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          </>
        )}
        <span className="sr-only">, switch organisation</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Organisations</DropdownMenuLabel>
        {organisations.map((org) => (
          <DropdownMenuItem key={org.slug} asChild>
            <Link href={`/w/${org.slug}`}>
              <OrgMark name={org.name} className="size-5 text-[10px]" />
              <span className="min-w-0 flex-1 truncate">{org.name}</span>
              {org.slug === current && <Check aria-label="Current" className="text-primary!" />}
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={`/w/${current}/settings`}>
            <Settings aria-hidden />
            Organisation settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/workspaces">
            <LayoutGrid aria-hidden />
            All workspaces and new organisation
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
