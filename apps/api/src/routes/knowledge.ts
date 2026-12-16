import { createHash } from "node:crypto";

import { resolveEmbedder } from "@zion/ai";
import { can } from "@zion/auth";
import type { Queryable } from "@zion/database";
import { forbidden, HttpError, ok } from "@zion/http";
import {
  cleanFileName,
  detectMediaType,
  KnowledgeFileError,
  searchKnowledge,
  type QueryEmbedding,
} from "@zion/knowledge";
import {
  createCollectionSchema,
  createDecisionSchema,
  createDocumentSchema,
  createDocumentVersionSchema,
  createMemorySchema,
  knowledgeSearchSchema,
  listCollectionsQuery,
  listMemoriesQuery,
  reviewMemorySchema,
  updateCollectionSchema,
  updateDecisionSchema,
  updateDocumentSchema,
  updateMemorySchema,
} from "@zion/validators";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import { callerOf, found, requireMember } from "../lib/access";
import type { ApiDeps } from "../lib/context";
import { many, one, updateSet } from "../lib/sql";

/**
 * Knowledge engine routes (ZION-056 … ZION-068). Every query runs as the user under RLS; the
 * explicit checks below only turn "not allowed" into clear 403s. Uploads are validated here and
 * stored privately; extraction and indexing happen in the worker (queue `knowledge-ingestion`).
 */
const params = z.object({ id: z.uuid() });
/** Base64 of a 10 MB file plus JSON overhead. */
const UPLOAD_BODY_LIMIT = 15 * 1024 * 1024;

const COLLECTION_COLUMNS = `c.id, c.organisation_id, c.scope, c.client_id, cl.name as client_name, c.project_id,
  p.name as project_name, c.name, c.description, c.created_at, c.updated_at,
  (select count(*) from public.knowledge_documents d where d.collection_id = c.id)::int as document_count,
  private.can_manage_collection(c.organisation_id, c.scope, c.client_id, c.project_id) as can_manage`;
const COLLECTION_FROM = `from public.knowledge_collections c
  left join public.clients cl on cl.id = c.client_id
  left join public.projects p on p.id = c.project_id`;

const DOCUMENT_COLUMNS = `d.id, d.organisation_id, d.collection_id, d.title, d.category, d.source_kind, d.status,
  d.error_message, d.chunk_count, d.latest_version, cv.version as current_version, d.created_at, d.updated_at,
  j.status as job_status, j.stage as job_stage, j.progress as job_progress`;
const DOCUMENT_FROM = `from public.knowledge_documents d
  left join public.knowledge_document_versions cv on cv.id = d.current_version_id
  left join lateral (select status, stage, progress from public.knowledge_ingestion_jobs jj
    where jj.document_id = d.id order by jj.created_at desc limit 1) j on true`;

/** Collections that apply to a project: organisation-wide, its client's and its own. */
const PROJECT_SCOPE = `c.organisation_id = pr.organisation_id and (c.scope = 'organisation'
  or (c.scope = 'client' and c.client_id = pr.client_id) or (c.scope = 'project' and c.project_id = pr.id))`;

interface CollectionRow {
  id: string;
  organisationId: string;
  scope: "organisation" | "client" | "project";
  projectId: string | null;
  name: string;
  canManage: boolean;
}

interface DocumentRow {
  id: string;
  organisationId: string;
  collectionId: string;
  title: string;
  sourceKind: "upload" | "article";
  latestVersion: number;
  currentVersionId: string | null;
  canManage: boolean;
}

async function loadCollection(tx: Queryable, id: string): Promise<CollectionRow> {
  return found(
    await one<CollectionRow>(
      tx,
      `select ${COLLECTION_COLUMNS} ${COLLECTION_FROM} where c.id = $1`,
      [id],
    ),
    "Collection",
  );
}

async function loadDocument(tx: Queryable, id: string): Promise<DocumentRow> {
  return found(
    await one<DocumentRow>(
      tx,
      `select d.id, d.organisation_id, d.collection_id, d.title, d.source_kind, d.latest_version,
         d.current_version_id, private.manages_collection(d.collection_id) as can_manage
       from public.knowledge_documents d where d.id = $1`,
      [id],
    ),
    "Document",
  );
}

function requireManage(target: { canManage: boolean }) {
  if (!target.canManage) throw forbidden("You can't change knowledge in this collection.");
}

async function canManageProject(tx: Queryable, projectId: string): Promise<boolean> {
  const row = await one<{ allowed: boolean }>(
    tx,
    "select private.can_manage_project($1) as allowed",
    [projectId],
  );
  return row?.allowed === true;
}

async function loadProject(tx: Queryable, id: string) {
  const project = found(
    await one<{ id: string; organisationId: string }>(
      tx,
      "select id, organisation_id from public.projects where id = $1",
      [id],
    ),
    "Project",
  );
  const role = await requireMember(tx, project.organisationId);
  return { ...project, role };
}

const slugify = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80) || "article";

interface VersionSource {
  file?: { name: string; contentBase64: string };
  article?: { markdown: string };
}

/** Validates the content, stores the original privately and queues indexing. */
export async function addVersion(
  tx: Queryable,
  userId: string,
  doc: {
    id: string;
    organisationId: string;
    collectionId: string;
    title: string;
    sourceKind: string;
  },
  source: VersionSource,
) {
  if ((doc.sourceKind === "article") !== !!source.article) {
    throw new HttpError(
      400,
      "BAD_REQUEST",
      doc.sourceKind === "article" ? "Articles are updated with new text." : "Upload a new file.",
    );
  }
  const bytes = source.file
    ? Buffer.from(source.file.contentBase64, "base64")
    : Buffer.from(source.article!.markdown, "utf8");
  const fileName = source.file ? cleanFileName(source.file.name) : `${slugify(doc.title)}.md`;
  let mediaType: string;
  try {
    mediaType = detectMediaType(fileName, bytes);
  } catch (error) {
    if (error instanceof KnowledgeFileError) throw new HttpError(400, "BAD_REQUEST", error.message);
    throw error;
  }
  const version = (await one<{ id: string; version: number }>(
    tx,
    `insert into public.knowledge_document_versions (organisation_id, collection_id, document_id, source_kind,
       file_name, media_type, size_bytes, sha256, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id, version`,
    [
      doc.organisationId,
      doc.collectionId,
      doc.id,
      doc.sourceKind,
      fileName,
      mediaType,
      bytes.byteLength,
      createHash("sha256").update(bytes).digest("hex"),
      userId,
    ],
  ))!;
  await tx.query("select private.store_knowledge_file($1, $2)", [version.id, bytes]);
  const job = (await one<{ id: string }>(
    tx,
    `insert into public.knowledge_ingestion_jobs (organisation_id, collection_id, document_id, version_id,
       reason, created_by) values ($1, $2, $3, $4, 'upload', $5) returning id`,
    [doc.organisationId, doc.collectionId, doc.id, version.id, userId],
  ))!;
  return { versionId: version.id, version: version.version, jobId: job.id, fileName };
}

export async function knowledgeRoutes(app: FastifyInstance, deps: ApiDeps) {
  const { db, ai, knowledge } = deps;
  const scoped = <T>(request: FastifyRequest, fn: (tx: Queryable) => Promise<T>) =>
    db.asUser(callerOf(request), fn);
  /** Queues after commit; when the queue is unavailable the job waits for the worker's sweep. */
  const enqueue = async (jobId: string) => {
    try {
      return await knowledge.enqueue(jobId);
    } catch (error) {
      app.log.warn({ jobId, err: (error as Error).message }, "knowledge job not queued");
      return false;
    }
  };

  // ───────────── Collections (ZION-056) ─────────────

  app.get("/knowledge/collections", async (request) => {
    const query = listCollectionsQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const role = await requireMember(tx, query.organisationId);
        const filter = query.projectId
          ? `and exists (select 1 from public.projects pr where pr.id = $2 and ${PROJECT_SCOPE})`
          : "";
        const collections = await many(
          tx,
          `select ${COLLECTION_COLUMNS} ${COLLECTION_FROM} where c.organisation_id = $1 ${filter}
           order by c.scope, c.name`,
          query.projectId ? [query.organisationId, query.projectId] : [query.organisationId],
        );
        return { collections, canCreateShared: role === "owner" || role === "admin" };
      }),
    );
  });

  app.post("/knowledge/collections", async (request, reply) => {
    const input = createCollectionSchema.parse(request.body);
    const caller = callerOf(request);
    const collection = await scoped(request, async (tx) => {
      await requireMember(tx, input.organisationId);
      if (input.clientId) {
        found(
          await one(tx, "select id from public.clients where id = $1 and organisation_id = $2", [
            input.clientId,
            input.organisationId,
          ]),
          "Client",
        );
      }
      if (input.projectId) {
        found(
          await one(tx, "select id from public.projects where id = $1 and organisation_id = $2", [
            input.projectId,
            input.organisationId,
          ]),
          "Project",
        );
      }
      const allowed = await one<{ allowed: boolean }>(
        tx,
        "select private.can_manage_collection($1, $2, $3, $4) as allowed",
        [input.organisationId, input.scope, input.clientId ?? null, input.projectId ?? null],
      );
      if (!allowed?.allowed) throw forbidden("You can't create a collection here.");
      const created = await one<{ id: string }>(
        tx,
        `insert into public.knowledge_collections (organisation_id, scope, client_id, project_id, name,
           description, created_by) values ($1, $2, $3, $4, $5, $6, $7) returning id`,
        [
          input.organisationId,
          input.scope,
          input.clientId ?? null,
          input.projectId ?? null,
          input.name,
          input.description,
          caller.userId,
        ],
      );
      return loadCollection(tx, created!.id);
    });
    return reply.code(201).send(ok(request, collection));
  });

  app.get("/knowledge/collections/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const collection = await loadCollection(tx, id);
        const documents = await many(
          tx,
          `select ${DOCUMENT_COLUMNS} ${DOCUMENT_FROM} where d.collection_id = $1 order by d.updated_at desc`,
          [id],
        );
        return { collection, documents };
      }),
    );
  });

  app.patch("/knowledge/collections/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateCollectionSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        requireManage(await loadCollection(tx, id));
        const { clause, values } = updateSet(input, ["name", "description"], 2);
        await tx.query(`update public.knowledge_collections set ${clause} where id = $1`, [
          id,
          ...values,
        ]);
        return loadCollection(tx, id);
      }),
    );
  });

  /** Deleting a collection removes its documents, originals, chunks and vectors. */
  app.delete("/knowledge/collections/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        requireManage(await loadCollection(tx, id));
        await tx.query("delete from public.knowledge_collections where id = $1", [id]);
        return { id, deleted: true };
      }),
    );
  });

  // ───────────── Documents (ZION-057, ZION-064, ZION-065) ─────────────

  app.post(
    "/knowledge/collections/:id/documents",
    { bodyLimit: UPLOAD_BODY_LIMIT },
    async (request, reply) => {
      const { id } = params.parse(request.params);
      const input = createDocumentSchema.parse(request.body);
      const caller = callerOf(request);
      const result = await scoped(request, async (tx) => {
        const collection = await loadCollection(tx, id);
        requireManage(collection);
        const fallbackTitle = input.file
          ? cleanFileName(input.file.name).replace(/\.[a-z0-9]+$/i, "")
          : "Untitled article";
        const title = (input.title || fallbackTitle).slice(0, 200);
        if (input.file) {
          const sha = createHash("sha256")
            .update(Buffer.from(input.file.contentBase64, "base64"))
            .digest("hex");
          const duplicate = await one<{ title: string }>(
            tx,
            `select d.title from public.knowledge_documents d
             join public.knowledge_document_versions v on v.id = d.current_version_id
             where d.collection_id = $1 and v.sha256 = $2`,
            [id, sha],
          );
          if (duplicate) {
            throw new HttpError(
              409,
              "CONFLICT",
              `This file is already in the collection as “${duplicate.title}”.`,
            );
          }
        }
        const doc = (await one<{ id: string }>(
          tx,
          `insert into public.knowledge_documents (organisation_id, collection_id, title, category, source_kind,
             created_by) values ($1, $2, $3, $4, $5, $6) returning id`,
          [
            collection.organisationId,
            id,
            title,
            input.category,
            input.article ? "article" : "upload",
            caller.userId,
          ],
        ))!;
        const version = await addVersion(
          tx,
          caller.userId,
          {
            id: doc.id,
            organisationId: collection.organisationId,
            collectionId: id,
            title,
            sourceKind: input.article ? "article" : "upload",
          },
          input,
        );
        return { documentId: doc.id, ...version };
      });
      const queued = await enqueue(result.jobId);
      return reply.code(201).send(ok(request, { ...result, queued }));
    },
  );

  app.get("/knowledge/documents/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const doc = await loadDocument(tx, id);
        const [document, collection, versions, jobs, chunks] = await Promise.all([
          one(tx, `select ${DOCUMENT_COLUMNS} ${DOCUMENT_FROM} where d.id = $1`, [id]),
          loadCollection(tx, doc.collectionId),
          many(
            tx,
            `select v.id, v.version, v.file_name, v.media_type, v.size_bytes, v.sha256, v.status, v.char_count,
               v.page_count, v.chunk_count, v.embedding_model, v.warning, v.error_message, v.indexed_at,
               v.created_at, pf.full_name as created_by_name
             from public.knowledge_document_versions v left join public.profiles pf on pf.id = v.created_by
             where v.document_id = $1 order by v.version desc`,
            [id],
          ),
          many(
            tx,
            `select id, version_id, reason, status, stage, progress, attempts, error_message, created_at,
               started_at, finished_at
             from public.knowledge_ingestion_jobs where document_id = $1 order by created_at desc limit 10`,
            [id],
          ),
          many(
            tx,
            `select k.ordinal, k.heading, k.page, left(k.content, 600) as content, k.token_count,
               exists (select 1 from public.knowledge_embeddings e where e.chunk_id = k.id) as embedded
             from public.knowledge_chunks k where k.document_id = $1 order by k.ordinal limit 40`,
            [id],
          ),
        ]);
        const latest = versions[0] as { id: string } | undefined;
        const articleText =
          doc.sourceKind === "article" && latest
            ? ((
                await one<{ text: string | null }>(
                  tx,
                  "select private.knowledge_file_text($1) as text",
                  [latest.id],
                )
              )?.text ?? null)
            : null;
        return {
          document: { ...document, canManage: doc.canManage },
          collection,
          versions,
          jobs,
          chunks,
          articleText,
        };
      }),
    );
  });

  app.patch("/knowledge/documents/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateDocumentSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        requireManage(await loadDocument(tx, id));
        const { clause, values } = updateSet(input, ["title", "category"], 2);
        await tx.query(`update public.knowledge_documents set ${clause} where id = $1`, [
          id,
          ...values,
        ]);
        return one(tx, `select ${DOCUMENT_COLUMNS} ${DOCUMENT_FROM} where d.id = $1`, [id]);
      }),
    );
  });

  /** Removes the document, every version's original, chunks and vectors (cascade). */
  app.delete("/knowledge/documents/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        requireManage(await loadDocument(tx, id));
        await tx.query("delete from public.knowledge_documents where id = $1", [id]);
        return { id, deleted: true };
      }),
    );
  });

  app.post(
    "/knowledge/documents/:id/versions",
    { bodyLimit: UPLOAD_BODY_LIMIT },
    async (request, reply) => {
      const { id } = params.parse(request.params);
      const input = createDocumentVersionSchema.parse(request.body);
      const caller = callerOf(request);
      const result = await scoped(request, async (tx) => {
        const doc = await loadDocument(tx, id);
        requireManage(doc);
        return addVersion(tx, caller.userId, doc, input);
      });
      const queued = await enqueue(result.jobId);
      return reply.code(201).send(ok(request, { documentId: id, ...result, queued }));
    },
  );

  /** Re-indexes the searchable version (or the latest one if none is searchable yet). */
  app.post("/knowledge/documents/:id/reindex", async (request, reply) => {
    const { id } = params.parse(request.params);
    const caller = callerOf(request);
    const result = await scoped(request, async (tx) => {
      const doc = await loadDocument(tx, id);
      requireManage(doc);
      const busy = await one(
        tx,
        "select 1 from public.knowledge_ingestion_jobs where document_id = $1 and status in ('queued', 'running')",
        [id],
      );
      if (busy) throw new HttpError(409, "CONFLICT", "This document is already being indexed.");
      const version = found(
        await one<{ id: string }>(
          tx,
          `select id from public.knowledge_document_versions where document_id = $1
           order by (id = $2) desc, version desc limit 1`,
          [id, doc.currentVersionId],
        ),
        "Version",
      );
      const job = (await one<{ id: string }>(
        tx,
        `insert into public.knowledge_ingestion_jobs (organisation_id, collection_id, document_id, version_id,
           reason, created_by) values ($1, $2, $3, $4, 'reindex', $5) returning id`,
        [doc.organisationId, doc.collectionId, id, version.id, caller.userId],
      ))!;
      return { documentId: id, versionId: version.id, jobId: job.id };
    });
    const queued = await enqueue(result.jobId);
    return reply.code(202).send(ok(request, { ...result, queued }));
  });

  // ───────────── Project knowledge and search (ZION-061 … ZION-063) ─────────────

  app.get("/projects/:id/knowledge", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const project = await loadProject(tx, id);
        const collections = await many(
          tx,
          `select ${COLLECTION_COLUMNS} ${COLLECTION_FROM}
           where exists (select 1 from public.projects pr where pr.id = $1 and ${PROJECT_SCOPE})
           order by c.scope, c.name`,
          [id],
        );
        return {
          collections,
          canManageProject: await canManageProject(tx, id),
          canUseAi: can(project.role, "ai.chat"),
        };
      }),
    );
  });

  app.post("/projects/:id/knowledge/search", async (request) => {
    const { id } = params.parse(request.params);
    const input = knowledgeSearchSchema.parse(request.body);
    const caller = callerOf(request);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const project = await loadProject(tx, id);
        let embedding: QueryEmbedding | null = null;
        let mode: "hybrid" | "keyword" = "keyword";
        // Vector search costs tokens, so it is for members who can use AI; others search keywords.
        if (can(project.role, "ai.chat")) {
          const embedder = await resolveEmbedder(
            tx,
            project.organisationId,
            {
              vault: ai.vault,
              simulatedEnabled: ai.simulatedEnabled,
              createEmbedder: ai.createEmbedder,
            },
            "user",
          );
          if (embedder) {
            try {
              const result = await embedder.embed([input.query], AbortSignal.timeout(15_000));
              embedding = {
                model: embedder.model,
                vector: result.vectors[0]!,
                minSimilarity: embedder.minSimilarity,
              };
              mode = "hybrid";
              if (result.inputTokens > 0) {
                await tx.query(
                  `insert into public.ai_usage (organisation_id, project_id, user_id, provider_kind, model_name,
                     input_tokens, output_tokens, cost_usd, purpose) values ($1, $2, $3, $4, $5, $6, 0, $7, 'embedding')`,
                  [
                    project.organisationId,
                    id,
                    caller.userId,
                    embedder.provider,
                    embedder.model,
                    result.inputTokens,
                    (result.inputTokens * embedder.pricePerMTok) / 1_000_000,
                  ],
                );
              }
            } catch {
              // keyword search still works
            }
          }
        }
        const results = await searchKnowledge(tx, {
          projectId: id,
          query: input.query,
          embedding,
          limit: input.limit,
        });
        return {
          mode,
          results: results.map((r, i) => ({ ...r, n: i + 1, score: Number(r.score.toFixed(4)) })),
        };
      }),
    );
  });

  // ───────────── Project memory (ZION-066) ─────────────

  const MEMORY_COLUMNS = `m.id, m.project_id, m.environment_id, e.name as environment_name, m.statement, m.details,
    m.source_kind, m.source_conversation_id, m.source_message_id, m.status, m.version, m.proposed_by,
    pp.full_name as proposed_by_name, m.reviewed_by, rp.full_name as reviewed_by_name, m.reviewed_at,
    m.review_note, m.created_at, m.updated_at`;
  const MEMORY_FROM = `from public.project_memories m
    left join public.project_environments e on e.id = m.environment_id
    left join public.profiles pp on pp.id = m.proposed_by
    left join public.profiles rp on rp.id = m.reviewed_by`;

  async function loadMemory(tx: Queryable, id: string) {
    return found(
      await one<{
        id: string;
        organisationId: string;
        projectId: string;
        status: string;
        proposedBy: string | null;
        editedBy: string | null;
      }>(
        tx,
        "select id, organisation_id, project_id, status, proposed_by, edited_by from public.project_memories where id = $1",
        [id],
      ),
      "Memory",
    );
  }

  app.get("/projects/:id/memories", async (request) => {
    const { id } = params.parse(request.params);
    const query = listMemoriesQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadProject(tx, id);
        const memories = await many(
          tx,
          `select ${MEMORY_COLUMNS} ${MEMORY_FROM} where m.project_id = $1 and ($2::text is null or m.status::text = $2)
           order by (m.status = 'proposed') desc, m.updated_at desc limit 200`,
          [id, query.status ?? null],
        );
        return { memories, canReview: await canManageProject(tx, id) };
      }),
    );
  });

  /** Anyone who can use AI may propose a fact; it is not used as a fact until verified. */
  app.post("/projects/:id/memories", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = createMemorySchema.parse(request.body);
    const caller = callerOf(request);
    const memory = await scoped(request, async (tx) => {
      const project = await loadProject(tx, id);
      if (!can(project.role, "ai.chat"))
        throw forbidden("Your role cannot propose project memory.");
      let conversationId: string | null = null;
      if (input.sourceMessageId) {
        const source = found(
          await one<{ conversationId: string }>(
            tx,
            `select m.conversation_id from public.ai_messages m
             join public.ai_conversations c on c.id = m.conversation_id
             where m.id = $1 and c.project_id = $2`,
            [input.sourceMessageId, id],
          ),
          "Message",
        );
        conversationId = source.conversationId;
      }
      if (input.environmentId) {
        found(
          await one(
            tx,
            "select id from public.project_environments where id = $1 and project_id = $2",
            [input.environmentId, id],
          ),
          "Environment",
        );
      }
      const created = await one<{ id: string }>(
        tx,
        `insert into public.project_memories (organisation_id, project_id, environment_id, statement, details,
           source_kind, source_conversation_id, source_message_id, status, proposed_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'proposed', $9) returning id`,
        [
          project.organisationId,
          id,
          input.environmentId ?? null,
          input.statement,
          input.details,
          input.sourceMessageId ? "conversation" : "manual",
          conversationId,
          input.sourceMessageId ?? null,
          caller.userId,
        ],
      );
      return one(tx, `select ${MEMORY_COLUMNS} ${MEMORY_FROM} where m.id = $1`, [created!.id]);
    });
    return reply.code(201).send(ok(request, memory));
  });

  app.patch("/memories/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateMemorySchema.parse(request.body);
    const caller = callerOf(request);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const memory = await loadMemory(tx, id);
        const manager = await canManageProject(tx, memory.projectId);
        if (!manager && !(memory.proposedBy === caller.userId && memory.status === "proposed")) {
          throw forbidden("You can't edit this memory.");
        }
        if (input.environmentId) {
          found(
            await one(
              tx,
              "select id from public.project_environments where id = $1 and project_id = $2",
              [input.environmentId, memory.projectId],
            ),
            "Environment",
          );
        }
        const { clause, values } = updateSet(input, ["statement", "details", "environmentId"], 2);
        await tx.query(`update public.project_memories set ${clause} where id = $1`, [
          id,
          ...values,
        ]);
        return one(tx, `select ${MEMORY_COLUMNS} ${MEMORY_FROM} where m.id = $1`, [id]);
      }),
    );
  });

  for (const action of ["verify", "reject"] as const) {
    app.post(`/memories/:id/${action}`, async (request) => {
      const { id } = params.parse(request.params);
      const input = reviewMemorySchema.parse(request.body ?? {});
      const caller = callerOf(request);
      return ok(
        request,
        await scoped(request, async (tx) => {
          const memory = await loadMemory(tx, id);
          if (!(await canManageProject(tx, memory.projectId))) {
            throw forbidden("Only project managers and admins can review project memory.");
          }
          // Four eyes: a fact is verified by someone other than whoever proposed or last edited it
          // (admins excepted; A-4, D-070).
          const role = await requireMember(tx, memory.organisationId);
          if (
            action === "verify" &&
            (memory.proposedBy === caller.userId || memory.editedBy === caller.userId) &&
            role !== "owner" &&
            role !== "admin"
          ) {
            throw forbidden("Someone else needs to verify a fact you proposed or edited.");
          }
          await tx.query(
            "update public.project_memories set status = $2, review_note = $3 where id = $1",
            [id, action === "verify" ? "verified" : "rejected", input.note],
          );
          return one(tx, `select ${MEMORY_COLUMNS} ${MEMORY_FROM} where m.id = $1`, [id]);
        }),
      );
    });
  }

  app.delete("/memories/:id", async (request) => {
    const { id } = params.parse(request.params);
    const caller = callerOf(request);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const memory = await loadMemory(tx, id);
        const manager = await canManageProject(tx, memory.projectId);
        if (!manager && !(memory.proposedBy === caller.userId && memory.status === "proposed")) {
          throw forbidden("You can't delete this memory.");
        }
        await tx.query("delete from public.project_memories where id = $1", [id]);
        return { id, deleted: true };
      }),
    );
  });

  // ───────────── Architectural decision records (ZION-067) ─────────────

  const DECISION_COLUMNS = `a.id, a.project_id, a.number, a.title, a.status, a.context, a.decision, a.consequences,
    a.superseded_by_id, s.number as superseded_by_number, a.decided_by, dp.full_name as decided_by_name,
    a.decided_at, a.created_at, a.updated_at`;
  const DECISION_FROM = `from public.architectural_decisions a
    left join public.architectural_decisions s on s.id = a.superseded_by_id
    left join public.profiles dp on dp.id = a.decided_by`;

  app.get("/projects/:id/decisions", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadProject(tx, id);
        const decisions = await many(
          tx,
          `select ${DECISION_COLUMNS} ${DECISION_FROM} where a.project_id = $1 order by a.number desc`,
          [id],
        );
        return { decisions, canManage: await canManageProject(tx, id) };
      }),
    );
  });

  app.post("/projects/:id/decisions", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = createDecisionSchema.parse(request.body);
    const caller = callerOf(request);
    const decision = await scoped(request, async (tx) => {
      const project = await loadProject(tx, id);
      if (!(await canManageProject(tx, id)))
        throw forbidden("Only project managers can record decisions.");
      const created = await one<{ id: string }>(
        tx,
        `insert into public.architectural_decisions (organisation_id, project_id, title, status, context,
           decision, consequences, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
        [
          project.organisationId,
          id,
          input.title,
          input.status,
          input.context,
          input.decision,
          input.consequences,
          caller.userId,
        ],
      );
      return one(tx, `select ${DECISION_COLUMNS} ${DECISION_FROM} where a.id = $1`, [created!.id]);
    });
    return reply.code(201).send(ok(request, decision));
  });

  app.patch("/decisions/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateDecisionSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const decision = found(
          await one<{ projectId: string }>(
            tx,
            "select project_id from public.architectural_decisions where id = $1",
            [id],
          ),
          "Decision",
        );
        if (!(await canManageProject(tx, decision.projectId))) {
          throw forbidden("Only project managers can change decisions.");
        }
        const { clause, values } = updateSet(
          input,
          ["title", "status", "context", "decision", "consequences", "supersededById"],
          2,
        );
        await tx.query(`update public.architectural_decisions set ${clause} where id = $1`, [
          id,
          ...values,
        ]);
        return one(tx, `select ${DECISION_COLUMNS} ${DECISION_FROM} where a.id = $1`, [id]);
      }),
    );
  });
}
