"use server";

/**
 * Knowledge Server Actions (Phase 4). Thin, validated proxies to the Zion API, which re-checks
 * authentication, permissions and tenant scope, validates file content and queues indexing.
 * Files pass through as base64 and are never stored by the web app.
 */
import {
  createCollectionSchema,
  createDecisionSchema,
  createMemorySchema,
  idSchema,
  KNOWLEDGE_CATEGORIES,
  reviewMemorySchema,
  updateCollectionSchema,
  updateDecisionSchema,
  updateDocumentSchema,
  updateMemorySchema,
} from "@zion/validators";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/lib/action-state";
import { formObject, runAction } from "@/lib/actions";
import { api } from "@/lib/api";

type State = ActionState | undefined;
const enc = encodeURIComponent;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** File or Markdown from a form → the API's `{ file } | { article }` body. */
async function documentSource(form: FormData) {
  const upload = form.get("file");
  if (upload instanceof File && upload.size > 0) {
    if (upload.size > MAX_FILE_BYTES)
      throw new z.ZodError([
        {
          code: "custom",
          path: ["file"],
          message: "The file is larger than 10 MB.",
          input: upload.name,
        },
      ]);
    return {
      file: {
        name: upload.name,
        contentBase64: Buffer.from(await upload.arrayBuffer()).toString("base64"),
      },
    };
  }
  const markdown = String(form.get("markdown") ?? "").trim();
  if (markdown) return { article: { markdown } };
  throw new z.ZodError([
    { code: "custom", path: ["file"], message: "Choose a file or write the article.", input: null },
  ]);
}

const queuedMessage = (queued: boolean) =>
  queued
    ? "Uploaded. Indexing has started."
    : "Uploaded. Indexing starts when the worker is running.";

// ── Collections ─────────────────────────────
export async function createCollection(
  organisationId: string,
  orgSlug: string,
  _: State,
  form: FormData,
) {
  let id: string | undefined;
  const result = await runAction(async () => {
    const [scope, target] = String(form.get("target") ?? "").split(":");
    const input = createCollectionSchema.parse({
      organisationId,
      scope,
      clientId: scope === "client" ? target : undefined,
      projectId: scope === "project" ? target : undefined,
      ...formObject(form, ["name", "description"]),
    });
    ({
      data: { id },
    } = await api<{ id: string }>("POST", "/knowledge/collections", input));
  }, "Collection created.");
  if (id) redirect(`/w/${enc(orgSlug)}/knowledge/${enc(id)}`);
  return result;
}

export async function updateCollection(collectionId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = updateCollectionSchema.parse(formObject(form, ["name", "description"]));
    await api("PATCH", `/knowledge/collections/${enc(collectionId)}`, input);
  });
}

export async function deleteCollection(
  collectionId: string,
  orgSlug: string,
): Promise<ActionState> {
  const result = await runAction(async () => {
    await api("DELETE", `/knowledge/collections/${enc(idSchema.parse(collectionId))}`);
  }, "Collection deleted.");
  if (result.ok) redirect(`/w/${enc(orgSlug)}/knowledge`);
  return result;
}

// ── Documents ─────────────────────────────
export async function uploadDocument(collectionId: string, _: State, form: FormData) {
  let queued = false;
  const result = await runAction(async () => {
    const category = z.enum(KNOWLEDGE_CATEGORIES).parse(form.get("category") || "other");
    const title = String(form.get("title") ?? "").trim() || undefined;
    const { data } = await api<{ queued: boolean }>(
      "POST",
      `/knowledge/collections/${enc(collectionId)}/documents`,
      { title, category, ...(await documentSource(form)) },
    );
    queued = data.queued;
  });
  return result.ok ? { ...result, message: queuedMessage(queued) } : result;
}

export async function addDocumentVersion(documentId: string, _: State, form: FormData) {
  let queued = false;
  const result = await runAction(async () => {
    const { data } = await api<{ queued: boolean }>(
      "POST",
      `/knowledge/documents/${enc(documentId)}/versions`,
      await documentSource(form),
    );
    queued = data.queued;
  });
  return result.ok
    ? { ...result, message: queuedMessage(queued).replace("Uploaded", "New version saved") }
    : result;
}

export async function updateDocument(documentId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = updateDocumentSchema.parse(formObject(form, ["title", "category"]));
    await api("PATCH", `/knowledge/documents/${enc(documentId)}`, input);
  });
}

export async function reindexDocument(documentId: string): Promise<ActionState> {
  return runAction(async () => {
    await api("POST", `/knowledge/documents/${enc(documentId)}/reindex`);
  }, "Re-indexing has started.");
}

export async function deleteDocument(
  documentId: string,
  orgSlug: string,
  collectionId: string,
): Promise<ActionState> {
  const result = await runAction(async () => {
    await api("DELETE", `/knowledge/documents/${enc(documentId)}`);
  }, "Document deleted.");
  if (result.ok) redirect(`/w/${enc(orgSlug)}/knowledge/${enc(collectionId)}`);
  return result;
}

// ── Project memory ─────────────────────────────
export async function proposeMemory(projectId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = createMemorySchema.parse(
      formObject(form, ["statement", "details", "environmentId", "sourceMessageId"]),
    );
    await api("POST", `/projects/${enc(projectId)}/memories`, {
      ...input,
      sourceMessageId: input.sourceMessageId || undefined,
    });
  }, "Proposed. A project manager needs to verify it before the assistant treats it as a fact.");
}

export async function updateMemory(memoryId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = updateMemorySchema.parse(formObject(form, ["statement", "details"]));
    await api("PATCH", `/memories/${enc(memoryId)}`, input);
  });
}

export async function reviewMemory(
  memoryId: string,
  action: "verify" | "reject",
  _: State,
  form: FormData,
) {
  return runAction(
    async () => {
      const input = reviewMemorySchema.parse(formObject(form, ["note"]));
      await api("POST", `/memories/${enc(memoryId)}/${action}`, input);
    },
    action === "verify" ? "Verified." : "Rejected.",
  );
}

export async function deleteMemory(memoryId: string): Promise<ActionState> {
  return runAction(async () => {
    await api("DELETE", `/memories/${enc(memoryId)}`);
  }, "Memory deleted.");
}

// ── Architectural decisions ─────────────────────────────
export async function createDecision(projectId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = createDecisionSchema.parse(
      formObject(form, ["title", "status", "context", "decision", "consequences"]),
    );
    await api("POST", `/projects/${enc(projectId)}/decisions`, input);
  }, "Decision recorded.");
}

export async function updateDecision(decisionId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = updateDecisionSchema.parse(
      formObject(form, ["title", "status", "context", "decision", "consequences"]),
    );
    await api("PATCH", `/decisions/${enc(decisionId)}`, input);
  });
}
