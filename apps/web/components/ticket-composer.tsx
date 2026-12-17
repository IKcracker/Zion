"use client";

import { Button } from "@zion/ui/components/button";
import { cn } from "@zion/ui/lib/utils";
import { LoaderCircle, MessageSquareText, Reply, StickyNote, type LucideIcon } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import type { ActionState, FormAction } from "@/lib/action-state";

type Mode = "reply" | "note" | "customer";

const MODES: Record<
  Mode,
  { label: string; icon: LucideIcon; submit: string; hint: string; placeholder: string }
> = {
  reply: {
    label: "Reply",
    icon: Reply,
    submit: "Save draft",
    hint: "Saved as a draft. Someone else with approval rights signs it off before the customer sees it.",
    placeholder: "Write a reply to the customer…",
  },
  note: {
    label: "Internal note",
    icon: StickyNote,
    submit: "Add note",
    hint: "Only your team sees internal notes.",
    placeholder: "Add a note for the team…",
  },
  customer: {
    label: "Customer message",
    icon: MessageSquareText,
    submit: "Log message",
    hint: "Record a message the customer sent somewhere else, such as by phone or email.",
    placeholder: "Paste the customer's message…",
  },
};

/**
 * The Support Desk composer: one box for customer replies (which become drafts for approval),
 * internal notes and logged customer messages. Ctrl or ⌘ + Enter submits.
 */
export function TicketComposer({
  reply,
  comment,
}: {
  /** Absent when the ticket has no project yet: replies need a project. */
  reply?: FormAction;
  comment: FormAction;
}) {
  const [mode, setMode] = useState<Mode>(reply ? "reply" : "note");
  const [replyState, replyAction, replyPending] = useActionState<ActionState | undefined, FormData>(
    reply ?? (async () => ({ error: "Replies need a project." })),
    undefined,
  );
  const [commentState, commentAction, commentPending] = useActionState<
    ActionState | undefined,
    FormData
  >(comment, undefined);
  const form = useRef<HTMLFormElement>(null);
  const state = mode === "reply" ? replyState : commentState;
  const pending = mode === "reply" ? replyPending : commentPending;
  const current = MODES[mode];

  useEffect(() => {
    if (replyState?.ok || commentState?.ok) form.current?.reset();
  }, [replyState, commentState]);

  const modes = (Object.keys(MODES) as Mode[]).filter((m) => m !== "reply" || reply);

  return (
    <form
      ref={form}
      action={mode === "reply" ? replyAction : commentAction}
      className={cn(
        "rounded-xl border bg-surface shadow-elevated transition-colors focus-within:border-ring/60",
        mode === "note" ? "border-warning/40 bg-warning/[0.04]" : "border-border",
      )}
    >
      <div role="group" aria-label="Message type" className="flex gap-1 px-2 pt-2">
        {modes.map((m) => {
          const { icon: Icon, label } = MODES[m];
          return (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs transition-colors",
                mode === m
                  ? "bg-muted font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon aria-hidden className="size-3.5" />
              {label}
            </button>
          );
        })}
      </div>
      {mode !== "reply" && (
        <input type="hidden" name="kind" value={mode === "note" ? "internal" : "customer"} />
      )}
      <textarea
        name="body"
        required
        rows={3}
        maxLength={20000}
        aria-label={current.label}
        placeholder={current.placeholder}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
        className="block max-h-64 min-h-14 w-full resize-y sm:min-h-20 bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground"
      />
      <div className="flex flex-wrap items-center gap-2 px-3 pb-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {state?.error ? (
            <span role="alert" className="text-destructive">
              {state.error}
            </span>
          ) : state?.ok && state.message ? (
            <span role="status">{state.message}</span>
          ) : (
            <span className="max-sm:sr-only">{current.hint}</span>
          )}
        </p>
        <Button type="submit" size="sm" disabled={pending} aria-busy={pending}>
          {pending && <LoaderCircle aria-hidden className="animate-spin" />}
          {current.submit}
        </Button>
      </div>
    </form>
  );
}
