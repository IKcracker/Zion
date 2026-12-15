"use server";

/**
 * AI workspace Server Actions (Phase 3). Thin, validated proxies to the Zion API, which re-checks
 * authentication, permissions and tenant scope. Provider API keys go straight to the API, which
 * encrypts them; the web app never stores or renders them.
 */
import {
  aiProviderKeySchema,
  aiSettingsSchema,
  createAiProviderSchema,
  createConversationSchema,
  idSchema,
  updateAiModelSchema,
  updateConversationSchema,
  updateProjectSchema,
  usageLimitSchema,
} from "@zion/validators";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/lib/action-state";
import { checkbox, formObject, runAction } from "@/lib/actions";
import { api } from "@/lib/api";

type State = ActionState | undefined;
const enc = encodeURIComponent;

// ── Providers and models (owners/admins) ───────────────────────
export async function createAiProvider(organisationId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = createAiProviderSchema.parse({
      organisationId,
      kind: form.get("kind"),
      name: form.get("name"),
      apiKey: form.get("apiKey") || undefined,
    });
    await api("POST", "/ai/providers", input);
  }, "Provider added. Test it to activate it.");
}

export async function replaceAiProviderKey(providerId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = aiProviderKeySchema.parse({ apiKey: form.get("apiKey") });
    await api("PUT", `/ai/providers/${enc(providerId)}/credential`, input);
  }, "Key stored. Test the provider to activate it again.");
}

export async function testAiProvider(providerId: string): Promise<ActionState> {
  let failure: string | null = null;
  const result = await runAction(async () => {
    const { data } = await api<{ ok: boolean; error: string | null }>(
      "POST",
      `/ai/providers/${enc(providerId)}/test`,
    );
    if (!data.ok) failure = data.error ?? "The provider could not be reached.";
  }, "Connection works. The provider is active.");
  return failure ? { error: failure } : result;
}

export async function setAiProviderStatus(
  providerId: string,
  status: "active" | "disabled",
): Promise<ActionState> {
  return runAction(
    async () => {
      await api("PATCH", `/ai/providers/${enc(providerId)}`, { status });
    },
    status === "active" ? "Provider enabled." : "Provider disabled.",
  );
}

export async function deleteAiProvider(providerId: string): Promise<ActionState> {
  return runAction(async () => {
    await api("DELETE", `/ai/providers/${enc(providerId)}`);
  }, "Provider removed.");
}

export async function updateAiModel(modelId: string, _: State, form: FormData) {
  return runAction(async () => {
    const price = (field: string) => {
      const value = form.get(field);
      return value === null ? undefined : value === "" ? null : value;
    };
    const input = updateAiModelSchema.parse({
      enabled: checkbox(form, "enabled"),
      inputPrice: price("inputPrice") ?? undefined,
      outputPrice: price("outputPrice") ?? undefined,
      cacheReadPrice: price("cacheReadPrice"),
      cacheWritePrice: price("cacheWritePrice"),
    });
    await api("PATCH", `/ai/models/${enc(modelId)}`, input);
  }, "Model saved.");
}

export async function makeDefaultAiModel(modelId: string): Promise<ActionState> {
  return runAction(async () => {
    await api("PATCH", `/ai/models/${enc(modelId)}`, { isDefault: true });
  }, "Default model changed.");
}

export async function saveAiSettings(organisationId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = aiSettingsSchema.parse({
      organisationId,
      aiInstructions: String(form.get("aiInstructions") ?? ""),
    });
    await api("PUT", "/ai/settings", input);
  }, "Instructions saved. They apply to the next message in every conversation.");
}

// ── Project AI context (project managers) ──────────────────────
export async function saveProjectAiContext(projectId: string, _: State, form: FormData) {
  return runAction(async () => {
    const raw = formObject(form, ["aiInstructions", "businessRules", "defaultAiModelId"]);
    const input = updateProjectSchema.parse({
      aiInstructions: raw.aiInstructions,
      businessRules: raw.businessRules,
      defaultAiModelId: raw.defaultAiModelId || null,
    });
    await api("PATCH", `/projects/${enc(projectId)}`, input);
  }, "AI context saved.");
}

// ── Conversations ──────────────────────────────────────────────
export async function createConversation(orgSlug: string, _: State, form: FormData) {
  let id = "";
  const result = await runAction(async () => {
    const [projectId, environmentId] = String(form.get("scope") ?? "").split(":");
    const project = idSchema.parse(projectId);
    const input = createConversationSchema.parse({
      environmentId: environmentId || null,
      modelId: form.get("modelId") || undefined,
      title: form.get("title") || undefined,
      visibility: form.get("visibility") || undefined,
      toolsEnabled: Boolean(environmentId) && checkbox(form, "toolsEnabled"),
    });
    id = (await api<{ id: string }>("POST", `/projects/${enc(project)}/conversations`, input)).data
      .id;
  });
  if (result.ok) redirect(`/w/${orgSlug}/ai/${id}`);
  return result;
}

const conversationPatch = updateConversationSchema;
export async function updateConversation(
  conversationId: string,
  patch: z.input<typeof conversationPatch>,
): Promise<ActionState> {
  return runAction(async () => {
    await api("PATCH", `/conversations/${enc(conversationId)}`, conversationPatch.parse(patch));
  });
}

export async function renameConversation(conversationId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = conversationPatch.parse({ title: form.get("title") });
    await api("PATCH", `/conversations/${enc(conversationId)}`, input);
  }, "Renamed.");
}

export async function deleteConversation(orgSlug: string, conversationId: string) {
  const result = await runAction(async () => {
    await api("DELETE", `/conversations/${enc(conversationId)}`);
  });
  if (result.ok) redirect(`/w/${orgSlug}/ai`);
  return result;
}

export async function cancelReply(conversationId: string): Promise<ActionState> {
  return runAction(async () => {
    await api("POST", `/conversations/${enc(conversationId)}/cancel`);
  }, "Stopped.");
}

// ── Usage limits (owners/admins) ───────────────────────────────
export async function setUsageLimit(organisationId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = usageLimitSchema.parse({
      organisationId,
      projectId: form.get("projectId") || null,
      monthlyCostUsd: form.get("monthlyCostUsd"),
      warnPercent: form.get("warnPercent") || undefined,
    });
    await api("PUT", "/usage-limits", input);
  }, "Limit saved.");
}

export async function deleteUsageLimit(limitId: string): Promise<ActionState> {
  return runAction(async () => {
    await api("DELETE", `/usage-limits/${enc(limitId)}`);
  }, "Limit removed.");
}
