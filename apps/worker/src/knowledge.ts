import { resolveEmbedder, type EmbedderDeps } from "@zion/ai";
import type { PrivilegedDatabase } from "@zion/database";
import { runIngestionJob } from "@zion/knowledge";
import type { Queue } from "bullmq";
import type { HandlerMap } from "./processors";

/**
 * Knowledge ingestion (ZION-058 … ZION-060, ZION-065). Privileged: the pipeline scopes every
 * statement to the job's own organisation and records (see @zion/knowledge ingest.ts).
 */
export interface KnowledgeWorkerDeps extends EmbedderDeps {
  db: PrivilegedDatabase;
  queue: Queue;
}

/** Jobs left queued (API restarted, Redis briefly down) are re-queued; processing is idempotent. */
export async function requeueStaleJobs(deps: Pick<KnowledgeWorkerDeps, "db" | "queue">) {
  const { rows } = await deps.db.query<{ id: string }>(
    `select id from public.knowledge_ingestion_jobs
     where status = 'queued' and created_at < now() - interval '2 minutes'
     order by created_at limit 100`,
  );
  for (const row of rows) {
    await deps.queue.add("knowledge.ingest", { jobId: row.id }, { jobId: row.id });
  }
  return { requeued: rows.length };
}

export function knowledgeHandlers(deps: KnowledgeWorkerDeps): HandlerMap {
  return {
    "knowledge.ingest": (job) => {
      const jobId = String((job.data as { jobId?: unknown }).jobId ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(jobId))
        return Promise.resolve({ status: "skipped", reason: "bad id" });
      return runIngestionJob(
        {
          db: deps.db,
          resolveEmbedder: (db, organisationId) =>
            resolveEmbedder(db, organisationId, deps, "privileged"),
        },
        jobId,
        { finalAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1) },
      );
    },
    "knowledge.sweep": () => requeueStaleJobs(deps),
  };
}
