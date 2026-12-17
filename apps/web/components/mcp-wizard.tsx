"use client";

import { Button } from "@zion/ui/components/button";
import { Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { Alert } from "@zion/ui/components/states";
import { cn } from "@zion/ui/lib/utils";
import {
  Check,
  KeyRound,
  LoaderCircle,
  Lock,
  ShieldCheck,
  ShieldOff,
  type LucideIcon,
} from "lucide-react";
import { useActionState, useRef, useState, type ReactNode } from "react";
import type { ScopeGroup } from "@/components/mcp-forms";
import type { ActionState, FormAction } from "@/lib/action-state";

/**
 * Mirrors `namespaceFrom` in packages/mcp (which also pulls in server-only hashing, so it is not
 * imported here). It is only a preview: the API derives the real prefix.
 */
function previewNamespace(name: string): string {
  const base = name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_{2,}/g, "_")
    .slice(0, 24)
    .replace(/_+$/, "");
  const withLetter = /^[a-z]/.test(base) ? base : `m_${base}`;
  return withLetter.length >= 2 ? withLetter.slice(0, 24) : "mcp";
}

const STEPS = [
  { title: "Server", description: "Where it runs and what it is called" },
  { title: "Authentication", description: "How Zion signs in to it" },
  { title: "Limits", description: "Timeouts and call rate" },
  { title: "Review", description: "Check and register" },
] as const;

const AFTER = ["Test the connection", "Discover tools", "Review each tool", "Activate"];

/** Which step holds each field, so a server-side error can send the person back to it. */
const FIELD_STEP: Record<string, number> = {
  environmentId: 0,
  name: 0,
  url: 0,
  namespace: 0,
  description: 0,
  credential: 1,
  "credential.secret": 1,
  "credential.headerName": 1,
  "credential.authType": 1,
  timeoutMs: 2,
  rateLimitPerMinute: 2,
};

type AuthType = "none" | "bearer" | "api_key";

const AUTH: { value: AuthType; title: string; description: string; icon: LucideIcon }[] = [
  {
    value: "bearer",
    title: "Bearer token",
    description: "Sent as Authorization: Bearer …",
    icon: ShieldCheck,
  },
  {
    value: "api_key",
    title: "API key header",
    description: "Sent in a header you name",
    icon: KeyRound,
  },
  {
    value: "none",
    title: "No authentication",
    description: "Public servers only",
    icon: ShieldOff,
  },
];

/**
 * The guided MCP connection setup (docs/UI_UX_SPECIFICATION.md §8). One form split into steps:
 * each step is checked before the next, Enter never skips the review, and the secret is sent once,
 * straight to the API, which encrypts it. Registering creates a draft connection; the connection
 * page then walks through testing, discovery, tool review and activation.
 */
export function McpConnectionWizard({
  groups,
  action,
  defaultScope = "",
}: {
  groups: ScopeGroup[];
  action: FormAction;
  /** The header's project and environment, when it names one of `groups` (D-075). */
  defaultScope?: string;
}) {
  const offered = groups.some((g) => g.options.some((o) => o.value === defaultScope));
  const [state, formAction, pending] = useActionState<ActionState | undefined, FormData>(
    action,
    undefined,
  );
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const [name, setName] = useState("");
  const [auth, setAuth] = useState<AuthType>("bearer");
  const [summary, setSummary] = useState<Record<string, string>>({});
  const form = useRef<HTMLFormElement>(null);

  const stepValid = (index: number) => {
    const fieldset = form.current?.querySelector(`fieldset[data-step="${index}"]`);
    if (!fieldset) return true;
    for (const element of fieldset.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >("input, select, textarea")) {
      if (!element.checkValidity()) {
        element.reportValidity();
        return false;
      }
    }
    return true;
  };

  const go = (target: number) => {
    if (target > step) {
      for (let index = step; index < target; index += 1) {
        if (!stepValid(index)) {
          setStep(index);
          return;
        }
      }
    }
    if (target === STEPS.length - 1 && form.current) {
      const data = new FormData(form.current);
      const values: Record<string, string> = {};
      for (const [key, value] of data.entries()) {
        if (typeof value === "string") values[key] = value;
      }
      setSummary(values);
    }
    setStep(target);
    setReached((r) => Math.max(r, target));
    requestAnimationFrame(() =>
      form.current?.querySelector<HTMLElement>(`fieldset[data-step="${target}"] legend`)?.focus(),
    );
  };

  const scopeLabel = (() => {
    for (const group of groups) {
      const option = group.options.find((o) => o.value === summary.scope);
      if (option) return `${group.project} · ${option.label}`;
    }
    return "—";
  })();
  const errorSteps = new Set(
    (state?.fieldErrors ?? []).map(
      (issue) => FIELD_STEP[issue.path] ?? FIELD_STEP[issue.path.split(".")[0]!] ?? 0,
    ),
  );

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <nav aria-label="Setup steps" className="h-fit lg:sticky lg:top-6">
        <ol className="flex gap-1 overflow-x-auto lg:grid lg:gap-0.5">
          {STEPS.map((s, index) => {
            const done = index !== step && index < Math.max(step, reached);
            const current = index === step;
            return (
              <li key={s.title} className="shrink-0">
                <button
                  type="button"
                  disabled={index > reached}
                  aria-current={current ? "step" : undefined}
                  onClick={() => go(index)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors disabled:cursor-not-allowed",
                    current
                      ? "bg-muted font-medium"
                      : "hover:bg-muted/60 disabled:hover:bg-transparent",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold tabular-nums",
                      current && "border-primary bg-primary text-primary-foreground",
                      !current && done && "border-primary/40 bg-primary/10 text-primary",
                      !current && !done && "border-border text-muted-foreground",
                      errorSteps.has(index) &&
                        "border-destructive bg-destructive/10 text-destructive",
                    )}
                  >
                    {done && !current ? <Check className="size-3" /> : index + 1}
                  </span>
                  <span className="grid">
                    <span className={cn(index > reached && "text-muted-foreground")}>
                      {s.title}
                    </span>
                    <span className="hidden text-xs font-normal text-muted-foreground lg:block">
                      {s.description}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        <div className="mt-6 hidden border-t border-border pt-4 lg:block">
          <p className="mb-2 px-2 text-xs font-medium text-muted-foreground">After registering</p>
          <ol className="grid gap-1.5 px-2">
            {AFTER.map((item, index) => (
              <li key={item} className="flex items-center gap-2.5 text-xs text-muted-foreground">
                <span
                  aria-hidden
                  className="flex size-5 items-center justify-center rounded-full border border-dashed border-border text-[11px] tabular-nums"
                >
                  {STEPS.length + index + 1}
                </span>
                {item}
              </li>
            ))}
          </ol>
        </div>
      </nav>

      <form
        ref={form}
        action={formAction}
        onSubmit={(event) => {
          // Enter in a field moves forward instead of registering before the review.
          if (step < STEPS.length - 1) {
            event.preventDefault();
            go(step + 1);
          }
        }}
        className="grid min-w-0 content-start gap-6"
      >
        <Step index={0} current={step}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Project environment" htmlFor="scope">
              <Select id="scope" name="scope" required defaultValue={offered ? defaultScope : ""}>
                <option value="" disabled>
                  Choose an environment…
                </option>
                {groups.map((group) => (
                  <optgroup key={group.project} label={group.project}>
                    {group.options.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            </Field>
            <Field label="Name" htmlFor="mcp-name">
              <Input
                id="mcp-name"
                name="name"
                required
                maxLength={120}
                placeholder="Zoho CRM"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
          </div>
          <Field
            label="Endpoint URL"
            htmlFor="mcp-url"
            hint="A Streamable HTTP endpoint over https. Private and internal network addresses are refused."
          >
            <Input
              id="mcp-url"
              name="url"
              type="url"
              required
              maxLength={2048}
              placeholder="https://mcp.example.com/mcp"
              className="font-mono text-[13px]"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-[16rem_minmax(0,1fr)]">
            <Field
              label="Tool prefix (optional)"
              htmlFor="mcp-ns"
              hint="2–24 lowercase letters, digits or underscores."
            >
              <Input
                id="mcp-ns"
                name="namespace"
                pattern="[a-z][a-z0-9_]{1,23}"
                placeholder={previewNamespace(name || "mcp")}
                className="font-mono text-[13px]"
              />
            </Field>
            <div className="grid content-start gap-1.5">
              <span className="text-sm font-medium">Tools will appear as</span>
              <code className="truncate rounded-md border border-border bg-muted/40 px-2.5 py-2 font-mono text-xs">
                {previewNamespace(name || "mcp")}__search_records
              </code>
            </div>
          </div>
          <Field label="Description (optional)" htmlFor="mcp-desc">
            <Textarea
              id="mcp-desc"
              name="description"
              rows={2}
              maxLength={2000}
              placeholder="What the team uses this server for"
            />
          </Field>
        </Step>

        <Step index={1} current={step}>
          <fieldset className="grid gap-2 sm:grid-cols-3">
            <legend className="sr-only">Authentication method</legend>
            {AUTH.map(({ value, title, description, icon: Icon }) => (
              <label
                key={value}
                className={cn(
                  "relative flex cursor-pointer flex-col gap-1.5 rounded-lg border p-3 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring/40",
                  auth === value
                    ? "border-primary bg-primary/5"
                    : "border-border bg-surface hover:bg-muted/40",
                )}
              >
                <input
                  type="radio"
                  name="authType"
                  value={value}
                  checked={auth === value}
                  onChange={() => setAuth(value)}
                  className="sr-only"
                />
                <Icon aria-hidden className="size-4 text-muted-foreground" />
                <span className="text-sm font-medium">{title}</span>
                <span className="text-xs text-muted-foreground">{description}</span>
                {auth === value && (
                  <Check aria-hidden className="absolute top-3 right-3 size-4 text-primary" />
                )}
              </label>
            ))}
          </fieldset>
          {auth !== "none" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              {auth === "api_key" && (
                <Field label="Header name" htmlFor="auth-header">
                  <Input
                    id="auth-header"
                    name="headerName"
                    required
                    maxLength={64}
                    placeholder="X-API-Key"
                    className="font-mono text-[13px]"
                  />
                </Field>
              )}
              <Field label={auth === "bearer" ? "Token" : "Key"} htmlFor="auth-secret">
                <Input
                  id="auth-secret"
                  name="secret"
                  type="password"
                  required
                  autoComplete="off"
                  maxLength={8192}
                />
              </Field>
            </div>
          ) : (
            <Alert tone="info">
              Without authentication anyone who knows the URL can call this server. Zion still
              reviews every tool and applies its policy to every call.
            </Alert>
          )}
          <p className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
            <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            The secret goes straight to the Zion API, which encrypts it before storing it. It is
            never sent back to the browser and is never shown again; you can rotate it later.
          </p>
        </Step>

        <Step index={2} current={step}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Timeout (ms)"
              htmlFor="mcp-timeout"
              hint="How long one call may take before Zion gives up. 1,000–60,000."
            >
              <Input
                id="mcp-timeout"
                name="timeoutMs"
                type="number"
                inputMode="numeric"
                min={1000}
                max={60000}
                step={500}
                defaultValue={15000}
                required
                className="tabular-nums"
              />
            </Field>
            <Field
              label="Calls per minute"
              htmlFor="mcp-rate"
              hint="Across everyone and every agent using this connection. 1–600."
            >
              <Input
                id="mcp-rate"
                name="rateLimitPerMinute"
                type="number"
                inputMode="numeric"
                min={1}
                max={600}
                defaultValue={60}
                required
                className="tabular-nums"
              />
            </Field>
          </div>
        </Step>

        <Step index={3} current={step}>
          <dl className="divide-y divide-border rounded-lg border border-border bg-surface text-sm">
            {[
              ["Environment", scopeLabel, 0],
              ["Name", summary.name || "—", 0],
              [
                "Endpoint",
                <code key="u" className="font-mono text-xs break-all">
                  {summary.url}
                </code>,
                0,
              ],
              [
                "Tool prefix",
                <code key="n" className="font-mono text-xs">
                  {(summary.namespace || previewNamespace(summary.name || "mcp")) + "__"}
                </code>,
                0,
              ],
              [
                "Authentication",
                summary.authType === "none"
                  ? "None"
                  : `${summary.authType === "api_key" ? `API key in ${summary.headerName || "a header"}` : "Bearer token"} · •••••••• (encrypted when you register)`,
                1,
              ],
              [
                "Limits",
                `${Number(summary.timeoutMs || 0).toLocaleString("en-GB")} ms timeout · ${summary.rateLimitPerMinute || "—"} calls a minute`,
                2,
              ],
            ].map(([term, value, target]) => (
              <div key={term as string} className="flex items-baseline gap-4 px-4 py-2.5">
                <dt className="w-32 shrink-0 text-muted-foreground">{term as string}</dt>
                <dd className="min-w-0 flex-1">{value as ReactNode}</dd>
                <button
                  type="button"
                  onClick={() => go(target as number)}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  Edit<span className="sr-only"> {term as string}</span>
                </button>
              </div>
            ))}
          </dl>
          <div className="rounded-lg border border-border bg-muted/30 p-4 text-sm">
            <p className="font-medium">What happens next</p>
            <p className="mt-1 text-muted-foreground">
              The connection is registered as a draft: nothing can call it yet. On its page you test
              it, discover its tools, review each tool&apos;s risk and policy, then activate it.
              Only approved, enabled tools are ever exposed, and every call goes through Zion&apos;s
              policy engine.
            </p>
          </div>
          {state?.error && (
            <Alert role="alert">
              <p>{state.error}</p>
              {state.fieldErrors && state.fieldErrors.length > 0 && (
                <ul className="mt-1 grid gap-0.5">
                  {state.fieldErrors.map((issue) => (
                    <li key={`${issue.path}:${issue.message}`}>
                      {issue.message}{" "}
                      <button
                        type="button"
                        className="font-medium underline"
                        onClick={() =>
                          go(FIELD_STEP[issue.path] ?? FIELD_STEP[issue.path.split(".")[0]!] ?? 0)
                        }
                      >
                        Fix it
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Alert>
          )}
        </Step>

        <div className="flex items-center justify-between gap-2 border-t border-border pt-4">
          <Button
            type="button"
            variant="outline"
            onClick={() => go(step - 1)}
            className={cn(step === 0 && "invisible")}
          >
            Back
          </Button>
          <span className="text-xs text-muted-foreground tabular-nums">
            Step {step + 1} of {STEPS.length}
          </span>
          {step < STEPS.length - 1 ? (
            <Button type="button" onClick={() => go(step + 1)}>
              Continue
            </Button>
          ) : (
            <Button type="submit" disabled={pending} aria-busy={pending}>
              {pending && <LoaderCircle aria-hidden className="animate-spin" />}
              {pending ? "Registering…" : "Register connection"}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

/** One step: hidden (but still submitted) when it is not the current one. */
function Step({
  index,
  current,
  children,
}: {
  index: number;
  current: number;
  children: ReactNode;
}) {
  const step = STEPS[index]!;
  return (
    <fieldset data-step={index} hidden={index !== current} className="grid min-w-0 gap-5">
      <legend tabIndex={-1} className="mb-5 outline-none">
        <span className="block text-base font-semibold">{step.title}</span>
        <span className="block text-sm text-muted-foreground">{step.description}</span>
      </legend>
      {children}
    </fieldset>
  );
}
