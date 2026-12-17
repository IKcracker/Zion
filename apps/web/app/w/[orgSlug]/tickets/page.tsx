import { Kbd } from "@zion/ui/components/kbd";
import { Inbox } from "lucide-react";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Support tickets" };

/** With no ticket open, the space beside the inbox explains how to work it (desktop only). */
export default function SupportDeskHome() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="flex size-11 items-center justify-center rounded-xl border border-border bg-surface text-muted-foreground shadow-card">
        <Inbox aria-hidden className="size-5" />
      </span>
      <h2 className="text-sm font-semibold">Select a ticket</h2>
      <p className="max-w-sm text-sm text-muted-foreground">
        Read the conversation and the AI investigation side by side. Replies stay drafts until a
        second person approves them.
      </p>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Kbd>j</Kbd>
        <Kbd>k</Kbd> next and previous <span aria-hidden>·</span> <Kbd>/</Kbd> search{" "}
        <span aria-hidden>·</span> <Kbd>Ctrl</Kbd>
        <Kbd>Enter</Kbd> send from the composer
      </p>
    </div>
  );
}
