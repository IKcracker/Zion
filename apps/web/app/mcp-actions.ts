"use server";

/**
 * MCP Server Actions (Phase 2). Thin, validated proxies to the Zion API, which re-checks
 * authentication, permissions, tenant scope and policy. Secrets entered here go straight to the
 * API, which encrypts them; they are never stored or rendered by the web app.
 */
import {
  createMcpConnectionSchema,
  createMcpTokenSchema,
  credentialInputSchema,
  executeToolSchema,
  idSchema,
  rejectApprovalSchema,
  updateMcpConnectionSchema,
  updateToolPolicySchema,
} from "@zion/validators";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/lib/action-state";
import { checkbox, formObject, runAction } from "@/lib/actions";
import { api } from "@/lib/api";

type State = ActionState | undefined;
const enc = encodeURIComponent;

/** `<projectId>:<environmentId>` from the grouped environment picker. */
function scopeFrom(form: FormData) {
  const [projectId, environmentId] = String(form.get("scope") ?? "").split(":");
  return z
    .object({ projectId: idSchema, environmentId: idSchema })
    .parse({ projectId, environmentId });
}

function credentialFrom(form: FormData) {
  const authType = String(form.get("authType") ?? "none");
  return credentialInputSchema.parse(
    authType === "none"
      ? { authType }
      : { authType, secret: form.get("secret"), headerName: form.get("headerName") || undefined },
  );
}

// ── Connections ────────────────────────────────────────────────
export async function createMcpConnection(orgSlug: string, _: State, form: FormData) {
  let id = "";
  const result = await runAction(async () => {
    const { projectId, environmentId } = scopeFrom(form);
    const input = createMcpConnectionSchema.parse({
      ...formObject(form, ["name", "description", "url", "timeoutMs", "rateLimitPerMinute"]),
      namespace: form.get("namespace") || undefined,
      environmentId,
      credential: credentialFrom(form),
    });
    id = (await api<{ id: string }>("POST", `/projects/${enc(projectId)}/mcp-connections`, input))
      .data.id;
  });
  if (result.ok) redirect(`/w/${orgSlug}/mcp/${id}`);
  return result;
}

export async function updateMcpConnection(connectionId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = updateMcpConnectionSchema.parse(
      formObject(form, ["name", "description", "url", "timeoutMs", "rateLimitPerMinute"]),
    );
    await api("PATCH", `/mcp-connections/${enc(connectionId)}`, input);
  }, "Connection saved.");
}

export async function replaceMcpCredential(connectionId: string, _: State, form: FormData) {
  return runAction(async () => {
    await api("PUT", `/mcp-connections/${enc(connectionId)}/credential`, credentialFrom(form));
  }, "Credential stored. Test the connection to confirm it works.");
}

export async function testMcpConnection(connectionId: string): Promise<ActionState> {
  let failure: string | null = null;
  const result = await runAction(async () => {
    const { data } = await api<{ status: string; error: string | null }>(
      "POST",
      `/mcp-connections/${enc(connectionId)}/test`,
    );
    if (data.status === "down") failure = data.error ?? "The server is unreachable.";
  }, "Connection test passed.");
  return result.ok && failure ? { error: `Connection test failed: ${failure}` } : result;
}

export async function discoverMcpTools(connectionId: string) {
  return runAction(async () => {
    await api("POST", `/mcp-connections/${enc(connectionId)}/discover`);
  }, "Discovery finished. New and changed tools wait for review.");
}

export async function setMcpConnectionStatus(connectionId: string, status: "activate" | "disable") {
  return runAction(
    async () => {
      await api("POST", `/mcp-connections/${enc(connectionId)}/${status}`);
    },
    status === "activate" ? "Connection activated." : "Connection disabled.",
  );
}

// ── Tools ──────────────────────────────────────────────────────
export async function reviewMcpTool(
  toolId: string,
  change: { reviewStatus?: "approved" | "rejected"; enabled?: boolean },
) {
  return runAction(async () => {
    await api("PATCH", `/mcp-tools/${enc(toolId)}/policy`, updateToolPolicySchema.parse(change));
  });
}

export async function updateMcpToolPolicy(toolId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = updateToolPolicySchema.parse({
      ...formObject(form, ["riskLevel", "operationType", "policyMode"]),
      approvalRequired: checkbox(form, "approvalRequired"),
    });
    await api("PATCH", `/mcp-tools/${enc(toolId)}/policy`, input);
  }, "Tool policy saved.");
}

/** Runs a tool from the registry. The outcome is returned as JSON for display. */
export async function executeMcpTool(_: State, form: FormData): Promise<ActionState> {
  let outcome = "";
  const result = await runAction(async () => {
    const toolId = idSchema.parse(form.get("toolId"));
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(form.get("arguments") || "{}"));
    } catch {
      throw new z.ZodError([
        {
          code: "custom",
          path: ["arguments"],
          message: "Arguments must be valid JSON.",
          input: "",
        },
      ]);
    }
    const input = executeToolSchema.parse({ arguments: parsed });
    const { data } = await api("POST", `/mcp-tools/${enc(toolId)}/execute`, input);
    outcome = JSON.stringify(data, null, 2);
  }, "Done.");
  return result.ok ? { ...result, value: outcome } : result;
}

// ── Approvals ──────────────────────────────────────────────────
export async function approveAction(approvalId: string): Promise<ActionState> {
  let outcome: { status: string; reason?: string } | null = null;
  const result = await runAction(async () => {
    outcome = (
      await api<{ status: string; reason?: string }>(
        "POST",
        `/approvals/${enc(approvalId)}/approve`,
      )
    ).data;
  }, "Approved and executed.");
  const decided = outcome as { status: string; reason?: string } | null;
  if (result.ok && decided && decided.status !== "executed") {
    return { error: decided.reason ?? `The request ended as "${decided.status}".` };
  }
  return result;
}

export async function rejectAction(approvalId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = rejectApprovalSchema.parse(formObject(form, ["reason"]));
    await api("POST", `/approvals/${enc(approvalId)}/reject`, input);
  }, "Rejected.");
}

// ── External MCP client tokens ─────────────────────────────────
export async function createMcpToken(_: State, form: FormData): Promise<ActionState> {
  let issued = "";
  const result = await runAction(async () => {
    const { projectId, environmentId } = scopeFrom(form);
    const input = createMcpTokenSchema.parse({
      ...formObject(form, ["name", "expiresInDays"]),
      environmentId,
      scopes: form.getAll("scopes").map(String),
    });
    const { data } = await api<{ token: string; gatewayUrl: string }>(
      "POST",
      `/projects/${enc(projectId)}/mcp-tokens`,
      input,
    );
    issued = JSON.stringify({ token: data.token, gatewayUrl: data.gatewayUrl, name: input.name });
  }, "Token created. Copy it now — it will not be shown again.");
  return result.ok ? { ...result, value: issued } : result;
}

export async function revokeMcpToken(tokenId: string) {
  return runAction(async () => {
    await api("POST", `/mcp-tokens/${enc(tokenId)}/revoke`);
  }, "Token revoked.");
}
