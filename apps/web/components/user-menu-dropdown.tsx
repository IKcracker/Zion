"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@zion/ui/components/dropdown-menu";
import { BookOpen, LayoutGrid, LogOut, UserRound } from "lucide-react";
import Link from "next/link";
import { useRef } from "react";
import { signOut } from "@/app/(auth)/actions";

/**
 * The account menu behind the avatar. Signing out submits a form that lives outside the menu, so
 * closing the menu cannot cancel the submission.
 */
export function UserMenuDropdown({
  name,
  email,
  initials,
}: {
  name: string;
  email: string;
  initials: string;
}) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <>
      <form ref={form} action={signOut} hidden />
      <DropdownMenu>
        <DropdownMenuTrigger
          title={name}
          className="flex size-8 items-center justify-center rounded-full transition-shadow hover:ring-2 hover:ring-border data-[state=open]:ring-2 data-[state=open]:ring-ring"
        >
          <span
            aria-hidden
            className="flex size-7 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-foreground ring-1 ring-border"
          >
            {initials}
          </span>
          <span className="sr-only">Account menu for {name}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel className="grid gap-0.5">
            <span className="truncate text-sm font-medium text-foreground">{name}</span>
            <span className="truncate font-normal">{email}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href="/account">
              <UserRound aria-hidden />
              Account settings
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/workspaces">
              <LayoutGrid aria-hidden />
              All workspaces
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/docs">
              <BookOpen aria-hidden />
              Documentation
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => form.current?.requestSubmit()}>
            <LogOut aria-hidden />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
