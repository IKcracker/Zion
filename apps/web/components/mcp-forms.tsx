"use client";

import { Button } from "@zion/ui/components/button";
import { Checkbox, Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { Alert } from "@zion/ui/components/states";
import { useState, type ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import type { FormAction } from "@/lib/action-state";

export interface ScopeGroup {
  project: string;
  options: { value: string; label: string }[];
}

/** Grouped project → environment picker. Value is `<projectId>:<environmentId>`. */
export function ScopePicker({
  groups,
  id = "scope",
  label = "Project environment",
  placeholder = "Choose an environment…",
  defaultValue = "",
}: {
  groups: ScopeGroup[];
  id?: string;
  label?: string;
  placeholder?: string;
  /** Usually the header's scope (D-075); ignored when the picker does not offer it. */
  defaultValue?: string;
}) {
  const offered = groups.some((g) => g.options.some((o) => o.value === defaultValue));
  return (
    <Field label={label} htmlFor={id}>
      <Select id={id} name="scope" required defaultValue={offered ? defaultValue : ""}>
        <option value="" disabled>
          {placeholder}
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
  );
}

/** Authentication fields. The secret is write-only: it is sent to the API and never shown again. */
export function CredentialFields({ defaultType = "bearer" }: { defaultType?: string }) {
  const [type, setType] = useState(defaultType);
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Field label="Authentication" htmlFor="auth-type">
        <Select
          id="auth-type"
          name="authType"
          value={type}
          onChange={(e) => setType(e.target.value)}
        >
          <option value="none">None</option>
          <option value="bearer">Bearer token</option>
          <option value="api_key">API key header</option>
        </Select>
      </Field>
      {type === "api_key" && (
        <Field label="Header name" htmlFor="auth-header">
          <Input
            id="auth-header"
            name="headerName"
            required
            placeholder="X-API-Key"
            maxLength={64}
          />
        </Field>
      )}
      {type !== "none" && (
        <Field
          label="Secret"
          htmlFor="auth-secret"
          hint="Encrypted on the server; never shown again."
        >
          <Input
            id="auth-secret"
            name="secret"
            type="password"
            required
            autoComplete="off"
            maxLength={8192}
          />
        </Field>
      )}
    </div>
  );
}

function JsonBlock({ children }: { children: ReactNode }) {
  return (
    <pre className="max-h-96 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-xs">
      {children}
    </pre>
  );
}

/** Runs an enabled tool with JSON arguments; shows the policy outcome or the (untrusted) result. */
export function ToolTryForm({
  tools,
  action,
}: {
  tools: { id: string; label: string; example: string }[];
  action: FormAction;
}) {
  const [toolId, setToolId] = useState(tools[0]?.id ?? "");
  const [args, setArgs] = useState(tools[0]?.example ?? "{}");
  return (
    <ActionForm
      action={action}
      submitLabel="Run tool"
      pendingLabel="Running…"
      quiet
      renderValue={(value) => (
        <div className="grid gap-1">
          <p className="text-xs text-muted-foreground">
            Result from the MCP server. Treat it as untrusted data.
          </p>
          <JsonBlock>{value}</JsonBlock>
        </div>
      )}
    >
      <div className="grid gap-4 sm:grid-cols-[16rem_1fr]">
        <Field label="Tool" htmlFor="try-tool">
          <Select
            id="try-tool"
            name="toolId"
            value={toolId}
            onChange={(e) => {
              setToolId(e.target.value);
              setArgs(tools.find((t) => t.id === e.target.value)?.example ?? "{}");
            }}
          >
            {tools.map((tool) => (
              <option key={tool.id} value={tool.id}>
                {tool.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Arguments (JSON)" htmlFor="try-args">
          <Textarea
            id="try-args"
            name="arguments"
            rows={4}
            className="font-mono text-xs"
            value={args}
            onChange={(e) => setArgs(e.target.value)}
          />
        </Field>
      </div>
    </ActionForm>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => setCopied(true));
      }}
    >
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}

/** Issues a gateway token and shows it once, with connection instructions for MCP clients. */
export function TokenIssueForm({
  groups,
  action,
  canPropose,
}: {
  groups: ScopeGroup[];
  action: FormAction;
  canPropose: boolean;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel="Create token"
      resetOnSuccess
      renderValue={(value) => {
        const { token, gatewayUrl, name } = JSON.parse(value) as {
          token: string;
          gatewayUrl: string;
          name: string;
        };
        const serverName =
          name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "") || "zion";
        const command = `claude mcp add --transport http ${serverName} ${gatewayUrl} --header "Authorization: Bearer ${token}"`;
        return (
          <Alert tone="info">
            <div className="grid gap-3">
              <p className="font-medium">Copy this token now. It will not be shown again.</p>
              <div className="flex items-start gap-2">
                <code className="block flex-1 break-all text-xs">{token}</code>
                <CopyButton text={token} />
              </div>
              <p>
                Gateway URL: <code className="break-all text-xs">{gatewayUrl}</code>
              </p>
              <p>Claude Code:</p>
              <div className="flex items-start gap-2">
                <code className="block flex-1 break-all text-xs">{command}</code>
                <CopyButton text={command} />
              </div>
              <p className="text-xs">
                Other clients: Streamable HTTP transport, header{" "}
                <code>Authorization: Bearer &lt;token&gt;</code>.
              </p>
            </div>
          </Alert>
        );
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <ScopePicker groups={groups} id="token-scope" />
        <Field
          label="Name"
          htmlFor="token-name"
          hint="Where the token is used, e.g. “Claude Code — laptop”."
        >
          <Input id="token-name" name="name" required maxLength={120} />
        </Field>
        <Field label="Expires after (days)" htmlFor="token-days">
          <Input
            id="token-days"
            name="expiresInDays"
            type="number"
            min={1}
            max={90}
            defaultValue={30}
          />
        </Field>
        <fieldset className="grid gap-2 text-sm">
          <legend className="mb-1 font-medium">Scopes</legend>
          <label className="flex items-center gap-2">
            <Checkbox name="scopes" value="tools:list" defaultChecked />
            List tools
          </label>
          <label className="flex items-center gap-2">
            <Checkbox name="scopes" value="tools:read" defaultChecked />
            Run read tools
          </label>
          {canPropose && (
            <label className="flex items-center gap-2">
              <Checkbox name="scopes" value="actions:propose" />
              Propose changes (held for human approval)
            </label>
          )}
        </fieldset>
      </div>
    </ActionForm>
  );
}
