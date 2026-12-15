import type { PrivilegedDatabase, Queryable } from "@zion/database";

import { chunkBlocks, embeddingText, type Chunk } from "./chunk";
import { extractText } from "./extract";
import { KnowledgeFileError } from "./files";
import { vectorLiteral } from "./retrieve";

/**
 * Ingestion pipeline (ZION-058 … ZION-060, ZION-064, ZION-065). Runs in the worker with a
 * privileged connection (RLS does not apply), so every statement is scoped explicitly to the
 * job's own organisation, collection, document and version ids, read from the job row.
 *
 *   job → load original → extract → chunk → embed (optional) → one transaction:
 *   replace this version's chunks/vectors, make it current if it is the newest, delete the chunks
 *   and vectors of every other version, record embedding usage.
 */
export const EMBEDDING_DIMENSIONS = 1536;

export interface Embedder {
  provider: "openai" | "simulated";
  model: string;
  /** USD per million input tokens. */
  pricePerMTok: number;
  minSimilarity: number;
  embed(
    texts: string[],
    signal?: AbortSignal,
  ): Promise<{ vectors: number[][]; inputTokens: number }>;
}

/** Errors an embedder raises that retrying will not fix (bad key, no access). */
export class EmbedderUnavailableError extends Error {
  override readonly name = "EmbedderUnavailableError";
}

export interface IngestDeps {
  db: PrivilegedDatabase;
  /** The organisation's embedder, or null for full-text search only. */
  resolveEmbedder(db: Queryable, organisationId: string): Promise<Embedder | null>;
  batchSize?: number;
}

export interface IngestOptions {
  /** True on the last allowed attempt: embedding failures then fall back to full-text only. */
  finalAttempt: boolean;
}

export type IngestOutcome =
  | { status: "skipped"; reason: string }
  | {
      status: "succeeded";
      chunks: number;
      embedded: boolean;
      current: boolean;
      warning: string | null;
    }
  | { status: "failed"; message: string };

interface JobRow {
  id: string;
  organisationId: string;
  collectionId: string;
  documentId: string;
  versionId: string;
  status: string;
  version: number;
  mediaType: string;
  createdBy: string | null;
  projectId: string | null;
}

const JOB_SQL = `select j.id, j.organisation_id as "organisationId", j.collection_id as "collectionId",
  j.document_id as "documentId", j.version_id as "versionId", j.status::text as status, v.version,
  v.media_type as "mediaType", j.created_by as "createdBy", c.project_id as "projectId"
from public.knowledge_ingestion_jobs j
join public.knowledge_document_versions v on v.id = j.version_id and v.document_id = j.document_id
  and v.organisation_id = j.organisation_id
join public.knowledge_collections c on c.id = j.collection_id and c.organisation_id = j.organisation_id
where j.id = $1`;

const clip = (text: string, max = 480) => (text.length > max ? `${text.slice(0, max)}…` : text);

async function progress(db: Queryable, job: JobRow, stage: string, percent: number) {
  await db.query(
    `update public.knowledge_ingestion_jobs set stage = $2, progress = $3
     where id = $1 and organisation_id = $4`,
    [job.id, stage, percent, job.organisationId],
  );
}

/** Whether the organisation's monthly limit leaves room for embedding spend. */
async function withinBudget(db: Queryable, organisationId: string): Promise<boolean> {
  const { rows } = await db.query<{ exceeded: boolean }>(
    `select coalesce((select sum(u.cost_usd) from public.ai_usage u
         where u.organisation_id = $1 and u.created_at >= date_trunc('month', now())), 0)
       >= l.monthly_cost_usd as exceeded
     from public.usage_limits l where l.organisation_id = $1 and l.project_id is null`,
    [organisationId],
  );
  return !rows[0]?.exceeded;
}

async function embedAll(
  embedder: Embedder,
  chunks: Chunk[],
  batchSize: number,
  onBatch: (done: number) => Promise<void>,
): Promise<{ vectors: number[][]; inputTokens: number }> {
  const vectors: number[][] = [];
  let inputTokens = 0;
  for (let i = 0; i < chunks.length; i += batchSize) {
    const batch = chunks.slice(i, i + batchSize);
    const result = await embedder.embed(batch.map(embeddingText));
    if (
      result.vectors.length !== batch.length ||
      result.vectors.some(
        (v) => v.length !== EMBEDDING_DIMENSIONS || v.some((x) => !Number.isFinite(x)),
      )
    ) {
      throw new EmbedderUnavailableError(
        "The embedding model returned vectors of the wrong shape.",
      );
    }
    vectors.push(...result.vectors);
    inputTokens += result.inputTokens;
    await onBatch(vectors.length);
  }
  return { vectors, inputTokens };
}

async function markFailed(db: PrivilegedDatabase, job: JobRow, message: string) {
  await db.transaction(async (tx) => {
    await tx.query(
      `update public.knowledge_ingestion_jobs set status = 'failed', error_message = $2,
         finished_at = now() where id = $1 and organisation_id = $3`,
      [job.id, clip(message), job.organisationId],
    );
    await tx.query(
      `update public.knowledge_document_versions set status = 'failed', error_message = $2
       where id = $1 and organisation_id = $3 and status <> 'superseded'
         and not exists (select 1 from public.knowledge_documents d where d.current_version_id = $1)`,
      [job.versionId, clip(message), job.organisationId],
    );
    await tx.query(
      `update public.knowledge_documents set status = 'failed', error_message = $2
       where id = $1 and organisation_id = $3 and latest_version = $4`,
      [job.documentId, clip(message), job.organisationId, job.version],
    );
  });
}

/**
 * Processes one ingestion job. Problems with the file fail the job without retry; anything else
 * is thrown so the queue retries it (bounded), and recorded as failed on the final attempt.
 */
export async function runIngestionJob(
  deps: IngestDeps,
  jobId: string,
  options: IngestOptions,
): Promise<IngestOutcome> {
  const { db } = deps;
  const job = (await db.query<JobRow>(JOB_SQL, [jobId])).rows[0];
  if (!job) return { status: "skipped", reason: "The document was deleted." };
  if (job.status === "succeeded" || job.status === "failed") {
    return { status: "skipped", reason: `The job already ${job.status}.` };
  }

  await db.query(
    `update public.knowledge_ingestion_jobs set status = 'running', stage = 'extracting', progress = 5,
       attempts = attempts + 1, started_at = coalesce(started_at, now()), error_message = null
     where id = $1 and organisation_id = $2`,
    [job.id, job.organisationId],
  );
  await db.query(
    `update public.knowledge_document_versions set status = 'processing'
     where id = $1 and organisation_id = $2 and status in ('pending', 'failed', 'ready')`,
    [job.versionId, job.organisationId],
  );
  await db.query(
    `update public.knowledge_documents set status = 'processing', error_message = null
     where id = $1 and organisation_id = $2 and latest_version = $3`,
    [job.documentId, job.organisationId, job.version],
  );

  try {
    const file = (
      await db.query<{ content: Uint8Array }>(
        `select content from private.knowledge_files where version_id = $1 and organisation_id = $2`,
        [job.versionId, job.organisationId],
      )
    ).rows[0];
    if (!file) throw new KnowledgeFileError("The uploaded file is missing. Upload it again.");

    const extracted = await extractText(job.mediaType, new Uint8Array(file.content));
    await progress(db, job, "chunking", 30);
    const chunks = chunkBlocks(extracted.blocks);

    let warning: string | null = null;
    let embedding: { embedder: Embedder; vectors: number[][]; inputTokens: number } | null = null;
    const embedder = await deps.resolveEmbedder(db, job.organisationId);
    if (!embedder) {
      warning = "No embedding provider is active: the document is searchable by keywords only.";
    } else if (!(await withinBudget(db, job.organisationId))) {
      warning = "The monthly AI budget is used up: the document is searchable by keywords only.";
    } else {
      await progress(db, job, "embedding", 40);
      try {
        const result = await embedAll(embedder, chunks, deps.batchSize ?? 64, (done) =>
          progress(db, job, "embedding", 40 + Math.floor((done / chunks.length) * 50)),
        );
        embedding = { embedder, ...result };
      } catch (error) {
        if (!(error instanceof EmbedderUnavailableError) && !options.finalAttempt) throw error;
        warning = `Embeddings failed (${clip((error as Error).message, 160)}): the document is searchable by keywords only.`;
      }
    }

    await progress(db, job, "storing", 92);
    const current = await db.transaction(async (tx) => {
      // Serialise with other versions of the same document and with deletion.
      const doc = (
        await tx.query<{ currentVersion: number | null; latestVersion: number }>(
          `select (select v.version from public.knowledge_document_versions v
                   where v.id = d.current_version_id) as "currentVersion",
             d.latest_version as "latestVersion"
           from public.knowledge_documents d
           where d.id = $1 and d.organisation_id = $2 and d.collection_id = $3 for update`,
          [job.documentId, job.organisationId, job.collectionId],
        )
      ).rows[0];
      const exists = (
        await tx.query(
          `select 1 from public.knowledge_document_versions where id = $1 and organisation_id = $2`,
          [job.versionId, job.organisationId],
        )
      ).rows.length;
      if (!doc || !exists) return null;
      const isCurrent = doc.currentVersion === null || job.version >= doc.currentVersion;

      await tx.query(
        `delete from public.knowledge_chunks where version_id = $1 and organisation_id = $2`,
        [job.versionId, job.organisationId],
      );
      if (isCurrent) {
        const inserted = (
          await tx.query<{ id: string; ordinal: number }>(
            `insert into public.knowledge_chunks (organisation_id, collection_id, document_id, version_id,
               ordinal, heading, page, content, token_count)
             select $1, $2, $3, $4, t.ordinal, t.heading, t.page, t.content, t.token_count
             from unnest($5::int[], $6::text[], $7::int[], $8::text[], $9::int[])
               as t(ordinal, heading, page, content, token_count)
             returning id, ordinal`,
            [
              job.organisationId,
              job.collectionId,
              job.documentId,
              job.versionId,
              chunks.map((c) => c.ordinal),
              chunks.map((c) => c.heading),
              chunks.map((c) => c.page),
              chunks.map((c) => c.content),
              chunks.map((c) => c.tokenCount),
            ],
          )
        ).rows;
        if (embedding) {
          const idByOrdinal = new Map(inserted.map((r) => [Number(r.ordinal), r.id]));
          for (let i = 0; i < chunks.length; i += 200) {
            const slice = chunks.slice(i, i + 200);
            await tx.query(
              `insert into public.knowledge_embeddings (chunk_id, collection_id, organisation_id, model, embedding)
               select t.id, $1, $2, $3, t.v::extensions.vector
               from unnest($4::uuid[], $5::text[]) as t(id, v)`,
              [
                job.collectionId,
                job.organisationId,
                embedding.embedder.model,
                slice.map((c) => idByOrdinal.get(c.ordinal)),
                slice.map((_, j) => vectorLiteral(embedding.vectors[i + j]!)),
              ],
            );
          }
        }
        // Stale data: every other version's chunks and vectors leave the index.
        await tx.query(
          `delete from public.knowledge_chunks
           where document_id = $1 and organisation_id = $2 and version_id <> $3`,
          [job.documentId, job.organisationId, job.versionId],
        );
        await tx.query(
          `update public.knowledge_document_versions set status = 'superseded'
           where document_id = $1 and organisation_id = $2 and id <> $3 and version < $4
             and status in ('ready', 'pending', 'processing', 'failed')`,
          [job.documentId, job.organisationId, job.versionId, job.version],
        );
        await tx.query(
          `update public.knowledge_documents set current_version_id = $3, chunk_count = $4
           where id = $1 and organisation_id = $2`,
          [job.documentId, job.organisationId, job.versionId, chunks.length],
        );
      }
      await tx.query(
        `update public.knowledge_document_versions set status = $3, char_count = $4, page_count = $5,
           chunk_count = $6, embedding_model = $7, warning = $8, error_message = null,
           indexed_at = now()
         where id = $1 and organisation_id = $2`,
        [
          job.versionId,
          job.organisationId,
          isCurrent ? "ready" : "superseded",
          extracted.charCount,
          extracted.pageCount,
          chunks.length,
          embedding?.embedder.model ?? null,
          warning,
        ],
      );
      await tx.query(
        `update public.knowledge_documents set status = 'ready', error_message = null
         where id = $1 and organisation_id = $2 and latest_version = $3`,
        [job.documentId, job.organisationId, job.version],
      );
      await tx.query(
        `update public.knowledge_ingestion_jobs set status = 'succeeded', stage = 'done', progress = 100,
           error_message = $3, finished_at = now() where id = $1 and organisation_id = $2`,
        [job.id, job.organisationId, warning],
      );
      if (embedding && embedding.inputTokens > 0) {
        await tx.query(
          `insert into public.ai_usage (organisation_id, project_id, user_id, provider_kind, model_name,
             input_tokens, output_tokens, cost_usd, purpose)
           values ($1, $2, $3, $4, $5, $6, 0, $7, 'embedding')`,
          [
            job.organisationId,
            job.projectId,
            job.createdBy,
            embedding.embedder.provider,
            embedding.embedder.model,
            embedding.inputTokens,
            (embedding.inputTokens * embedding.embedder.pricePerMTok) / 1_000_000,
          ],
        );
      }
      return isCurrent;
    });
    if (current === null) return { status: "skipped", reason: "The document was deleted." };
    return {
      status: "succeeded",
      chunks: chunks.length,
      embedded: embedding !== null,
      current,
      warning,
    };
  } catch (error) {
    if (error instanceof KnowledgeFileError) {
      await markFailed(db, job, error.message);
      return { status: "failed", message: error.message };
    }
    if (options.finalAttempt) {
      await markFailed(db, job, "Indexing failed after several attempts. Try re-indexing later.");
    } else {
      await db.query(
        `update public.knowledge_ingestion_jobs set status = 'queued', error_message = $2
         where id = $1 and organisation_id = $3`,
        [job.id, "An attempt failed; retrying.", job.organisationId],
      );
    }
    throw error;
  }
}
