"use client";

import { Button, type ButtonProps } from "@zion/ui/components/button";
import { Alert } from "@zion/ui/components/states";
import { cn } from "@zion/ui/lib/utils";
import { useActionState, useEffect, useRef, type ReactNode } from "react";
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
  /** Renders something from a successful result, e.g. a one-time link. */
  renderValue?: (value: string) => ReactNode;
  inline?: boolean;
}

/** One form pattern for every mutation: pending state, API errors, field issues, success. */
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
  inline,
}: ActionFormProps) {
  const [state, formAction, pending] = useActionState<ActionState | undefined, FormData>(
    action,
    undefined,
  );
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state?.ok && resetOnSuccess) formRef.current?.reset();
  }, [state, resetOnSuccess]);

  return (
    <form
      ref={formRef}
      action={formAction}
      onSubmit={(event) => {
        if (confirm && !window.confirm(confirm)) event.preventDefault();
      }}
      className={cn(inline ? "inline-flex items-center gap-2" : "grid gap-4", className)}
    >
      {children}
      {state?.error && !inline && (
        <Alert>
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
      <div className={inline ? "contents" : "flex justify-end"}>
        <Button type="submit" variant={variant} size={size} disabled={pending}>
          {pending ? (pendingLabel ?? "Working…") : submitLabel}
        </Button>
      </div>
      {inline && state?.error && (
        <span role="alert" className="text-xs text-destructive">
          {state.error}
        </span>
      )}
    </form>
  );
}
