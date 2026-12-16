"use client";

import { Button, type ButtonProps } from "@zion/ui/components/button";
import { Alert } from "@zion/ui/components/states";
import { cn } from "@zion/ui/lib/utils";
import { AlertTriangle, LoaderCircle } from "lucide-react";
import { useActionState, useEffect, useId, useRef, type ReactNode } from "react";
import type { ActionState, FormAction } from "@/lib/action-state";

export interface ActionFormProps {
  action: FormAction;
  submitLabel: string;
  pendingLabel?: string;
  children?: ReactNode;
  className?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  /** Clear the inputs after a successful submit (create forms). */
  resetOnSuccess?: boolean;
  /** Ask before submitting (destructive actions). */
  confirm?: string;
  /** Hide the success message (for inline buttons). */
  quiet?: boolean;
  /**
   * Renders something from a successful result. Functions cannot cross the server/client
   * boundary, so server components use `valueLabel`; client wrappers may use `renderValue`.
   */
  renderValue?: (value: string) => ReactNode;
  /** Shows a successful result value (e.g. a one-time link) under this label. Server-safe. */
  valueLabel?: string;
  inline?: boolean;
  /** The submit button spans the form: for single-purpose forms such as sign-in. */
  wideSubmit?: boolean;
}

/**
 * One form pattern for every mutation: pending state, API errors, field issues, success.
 *
 * - A failed submit keeps every value, marks the fields the API named as invalid (red border,
 *   linked to the message) and moves focus to the first of them, or to the message.
 * - Typing in a marked field clears its mark.
 * - `confirm` opens a dialog in the page's own style (not the browser's), with Cancel focused,
 *   so a stray Enter never confirms a destructive action.
 */
export function ActionForm({
  action,
  submitLabel,
  pendingLabel,
  children,
  className,
  variant,
  size,
  resetOnSuccess,
  confirm,
  quiet,
  renderValue,
  valueLabel,
  inline,
  wideSubmit,
}: ActionFormProps) {
  const [state, formAction, pending] = useActionState<ActionState | undefined, FormData>(
    action,
    undefined,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const confirmed = useRef(false);
  const submitter = useRef<HTMLElement | null>(null);
  const errorId = useId();
  const dialogTitleId = useId();

  useEffect(() => {
    const form = formRef.current;
    if (!form || !state) return;
    if (state.ok) {
      if (resetOnSuccess) form.reset();
      return;
    }
    if (!state.error || inline) return;
    let first: HTMLElement | null = null;
    for (const issue of state.fieldErrors ?? []) {
      const field = issue.path ? form.elements.namedItem(issue.path) : null;
      if (field instanceof HTMLElement) {
        field.setAttribute("aria-invalid", "true");
        field.setAttribute("aria-describedby", errorId);
        first ??= field;
      }
    }
    (first ?? errorRef.current)?.focus();
  }, [state, resetOnSuccess, inline, errorId]);

  const destructive = variant === "destructive";

  return (
    <form
      ref={formRef}
      action={formAction}
      onSubmit={(event) => {
        if (confirm && !confirmed.current) {
          event.preventDefault();
          submitter.current = (event.nativeEvent as SubmitEvent).submitter;
          dialogRef.current?.showModal();
          return;
        }
        confirmed.current = false;
        // A new attempt starts clean; the server's answer marks what is still wrong.
        for (const field of event.currentTarget.querySelectorAll("[aria-invalid='true']")) {
          field.removeAttribute("aria-invalid");
        }
      }}
      onInput={(event) => {
        const target = event.target as HTMLElement;
        if (target.getAttribute("aria-invalid") === "true") {
          target.removeAttribute("aria-invalid");
          target.removeAttribute("aria-describedby");
        }
      }}
      className={cn(inline ? "inline-flex items-center gap-2" : "grid gap-4", className)}
    >
      {children}
      {state?.error && !inline && (
        <Alert ref={errorRef} id={errorId} tabIndex={-1} className="outline-none">
          <p>{state.error}</p>
          {state.fieldErrors && state.fieldErrors.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {state.fieldErrors.map((issue) => (
                <li key={`${issue.path}:${issue.message}`}>
                  {issue.path ? `${issue.path}: ` : ""}
                  {issue.message}
                </li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      {state?.ok && !quiet && !inline && state.message && (
        <Alert tone="success">{state.message}</Alert>
      )}
      {state?.ok && state.value && renderValue?.(state.value)}
      {state?.ok && state.value && valueLabel && (
        <Alert tone="info">
          <p className="mb-1 font-medium">{valueLabel}</p>
          <code className="block break-all text-xs">{state.value}</code>
        </Alert>
      )}
      <div className={inline ? "contents" : wideSubmit ? "grid" : "flex justify-end"}>
        <Button type="submit" variant={variant} size={size} disabled={pending} aria-busy={pending}>
          {pending && <LoaderCircle aria-hidden className="animate-spin" />}
          {pending ? (pendingLabel ?? "Working…") : submitLabel}
        </Button>
      </div>
      {inline && state?.error && (
        <span role="alert" className="text-xs text-destructive">
          {state.error}
        </span>
      )}
      {confirm && (
        <dialog
          ref={dialogRef}
          aria-labelledby={dialogTitleId}
          className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border border-border bg-surface p-0 text-foreground shadow-xl backdrop:bg-black/60"
          onClick={(event) => {
            if (event.target === dialogRef.current) dialogRef.current?.close();
          }}
        >
          <div className="grid gap-4 p-5">
            <div className="flex gap-3">
              {destructive && (
                <span
                  aria-hidden
                  className="flex size-9 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-destructive"
                >
                  <AlertTriangle className="size-4" />
                </span>
              )}
              <div className="grid gap-1">
                <h2 id={dialogTitleId} className="text-base font-semibold">
                  {submitLabel}?
                </h2>
                <p className="text-sm text-muted-foreground">{confirm}</p>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                autoFocus
                onClick={() => dialogRef.current?.close()}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant={destructive ? "destructive" : "default"}
                onClick={() => {
                  confirmed.current = true;
                  dialogRef.current?.close();
                  formRef.current?.requestSubmit(
                    submitter.current instanceof HTMLButtonElement ? submitter.current : undefined,
                  );
                }}
              >
                {submitLabel}
              </Button>
            </div>
          </div>
        </dialog>
      )}
    </form>
  );
}
