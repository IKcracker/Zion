import type * as React from "react";
import { cn } from "../lib/utils";

const control =
  "w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground shadow-card outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-muted-foreground hover:border-border-strong focus-visible:border-ring focus-visible:ring-4 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-4 aria-invalid:ring-destructive/15";

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return <input data-slot="input" className={cn(control, "h-10 py-1", className)} {...props} />;
}

export function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea data-slot="textarea" className={cn(control, "min-h-20 py-2", className)} {...props} />
  );
}

/** Native select: accessible and keyboard-friendly without extra dependencies. */
export function Select({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <select data-slot="select" className={cn(control, "h-10 py-1 pr-8", className)} {...props} />
  );
}

export function Label({ className, ...props }: React.ComponentProps<"label">) {
  return <label data-slot="label" className={cn("text-sm font-medium", className)} {...props} />;
}

export interface FieldProps {
  label: string;
  htmlFor: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}

/** Label + control + optional hint, stacked. */
export function Field({ label, htmlFor, hint, className, children }: FieldProps) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Checkbox({ className, ...props }: Omit<React.ComponentProps<"input">, "type">) {
  return (
    <input
      type="checkbox"
      data-slot="checkbox"
      className={cn("size-4 rounded border-border accent-primary", className)}
      {...props}
    />
  );
}
