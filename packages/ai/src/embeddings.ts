import type { Queryable } from "@zion/database";
import { EMBEDDING_DIMENSIONS, EmbedderUnavailableError, type Embedder } from "@zion/knowledge";
import { aiProviderContext, type Vault } from "@zion/security";
import OpenAI from "openai";

import { mapSdkError } from "./errors";
import { estimateTokens } from "./pricing";

/**
 * Embedding providers (ZION-060, decision D-035). Anthropic has no embeddings API, so an
 * organisation gets vector search from its active OpenAI provider (text-embedding-3-small, 1536
 * dimensions) or, in development, from the simulated embedder. Without either, knowledge is still
 * searchable by keywords.
 */
export const OPENAI_EMBEDDING_MODEL = "text-embedding-3-small";
export const OPENAI_EMBEDDING_PRICE = 0.02;
export const SIMULATED_EMBEDDING_MODEL = "zion-simulated-embedding";

export function openAIEmbedder(apiKey: string, options: { fetch?: typeof fetch } = {}): Embedder {
  const client = new OpenAI({
    apiKey,
    maxRetries: 2,
    timeout: 60_000,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  return {
    provider: "openai",
    model: OPENAI_EMBEDDING_MODEL,
    pricePerMTok: OPENAI_EMBEDDING_PRICE,
    minSimilarity: 0.25,
    async embed(texts, signal) {
      try {
        const response = await client.embeddings.create(
          { model: OPENAI_EMBEDDING_MODEL, input: texts, encoding_format: "float" },
          { signal },
        );
        const vectors = [...response.data]
          .sort((a, b) => a.index - b.index)
          .map((d) => d.embedding);
        return { vectors, inputTokens: response.usage.prompt_tokens };
      } catch (error) {
        const mapped = mapSdkError(error, OpenAI);
        if (["PROVIDER_AUTH", "MODEL_UNAVAILABLE", "PROVIDER_BAD_REQUEST"].includes(mapped.code)) {
          throw new EmbedderUnavailableError(mapped.message);
        }
        throw mapped;
      }
    },
  };
}

const STOP_WORDS = new Set(
  "the a an and or of to in on for with is are was were be by it this that as at from how what when where which who why do does did we you our your can should".split(
    " ",
  ),
);

/** Lower-cased words without common suffixes: enough for deterministic test retrieval. */
function terms(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w))
    .map((w) => w.replace(/(ing|ed|es|s)$/, "") || w);
}

function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Hashed bag of words, L2-normalised. Similar wording → similar vectors; no network. */
export function simulatedEmbedding(text: string): number[] {
  const vector = Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0);
  for (const term of terms(text)) {
    const hash = fnv1a(term);
    vector[hash % EMBEDDING_DIMENSIONS]! += hash & 0x80000000 ? -1 : 1;
  }
  const norm = Math.sqrt(vector.reduce((sum, x) => sum + x * x, 0)) || 1;
  return vector.map((x) => x / norm);
}

export function simulatedEmbedder(): Embedder {
  return {
    provider: "simulated",
    model: SIMULATED_EMBEDDING_MODEL,
    pricePerMTok: 0,
    minSimilarity: 0.15,
    embed(texts) {
      return Promise.resolve({
        vectors: texts.map(simulatedEmbedding),
        inputTokens: texts.reduce((sum, t) => sum + estimateTokens(t), 0),
      });
    },
  };
}

export interface EmbedderDeps {
  vault: Vault | null;
  simulatedEnabled: boolean;
  /** Injected in tests. */
  createEmbedder?: (kind: "openai" | "simulated", apiKey: string | null) => Embedder;
}

const defaultCreate = (kind: "openai" | "simulated", apiKey: string | null) =>
  kind === "openai" ? openAIEmbedder(apiKey!) : simulatedEmbedder();

/**
 * The organisation's embedder: its active OpenAI provider first, else the simulated one when this
 * server allows it. `privileged` reads the key directly (worker); otherwise the key is read through
 * the same access check as chat (the caller must be able to use AI in the organisation).
 */
export async function resolveEmbedder(
  db: Queryable,
  organisationId: string,
  deps: EmbedderDeps,
  mode: "user" | "privileged",
): Promise<Embedder | null> {
  const { rows } = await db.query<{ id: string; kind: "openai" | "simulated" }>(
    `select p.id, p.kind::text as kind from public.ai_providers p
     where p.organisation_id = $1 and p.status = 'active' and p.kind in ('openai', 'simulated')
     order by (p.kind = 'openai') desc, p.created_at`,
    [organisationId],
  );
  const create = deps.createEmbedder ?? defaultCreate;
  for (const provider of rows) {
    if (provider.kind === "simulated") {
      if (deps.simulatedEnabled) return create("simulated", null);
      continue;
    }
    if (!deps.vault) continue;
    const secret = (
      await db.query<{ ciphertext: string }>(
        mode === "privileged"
          ? `select s.ciphertext from private.ai_provider_secrets s
             join public.ai_providers p on p.id = s.provider_id
             where s.provider_id = $1 and p.organisation_id = $2`
          : `select ciphertext from private.ai_provider_secret($1) where organisation_id = $2`,
        [provider.id, organisationId],
      )
    ).rows[0];
    if (!secret) continue;
    const apiKey = deps.vault.decrypt(
      secret.ciphertext,
      aiProviderContext(organisationId, provider.id),
    );
    return create("openai", apiKey);
  }
  return null;
}
