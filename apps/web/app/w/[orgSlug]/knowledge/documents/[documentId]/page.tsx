import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input } from "@zion/ui/components/form";
import { Alert } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  addDocumentVersion,
  deleteDocument,
  reindexDocument,
  updateDocument,
} from "@/app/knowledge-actions";
import { ActionForm } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { CategorySelect, FileField, MarkdownField } from "@/components/knowledge-forms";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { apiGet } from "@/lib/api";
import { orNotFound } from "@/lib/data";
import {
  documentState,
  formatBytes,
  formatDateTime,
  KNOWLEDGE_STATUS_TONE,
  label,
} from "@/lib/format";
import type { KnowledgeDocumentDetail } from "@/lib/types";

export const metadata: Metadata = { title: "Knowledge document" };

type Props = PageProps<"/w/[orgSlug]/knowledge/documents/[documentId]">;

export default function DocumentPage({ params }: Props) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <DocumentDetail params={params} />
    </Suspense>
  );
}

async function DocumentDetail({ params }: Pick<Props, "params">) {
  const { orgSlug, documentId } = await params;
  const {
    document: doc,
    collection,
    versions,
    jobs,
    chunks,
    articleText,
  } = await orNotFound(
    apiGet<KnowledgeDocumentDetail>(`/knowledge/documents/${encodeURIComponent(documentId)}`),
  );
  const state = documentState(doc);
  const current = versions.find((v) => v.version === doc.currentVersion);

  return (
    <div className="grid gap-6">
      <AutoRefresh active={state.busy} />
      <PageHeader
        title={doc.title}
        description={
          <>
            <Link
              className="text-primary hover:underline"
              href={`/w/${orgSlug}/knowledge/${collection.id}`}
            >
              {collection.name}
            </Link>{" "}
            · {label(doc.category)} · {doc.sourceKind === "article" ? "Article" : "Uploaded file"}
          </>
        }
        actions={
          <StatusBadge tone={state.busy ? "info" : KNOWLEDGE_STATUS_TONE[doc.status]}>
            {state.text}
          </StatusBadge>
        }
      />

      {doc.errorMessage && (
        <Alert>
          {doc.errorMessage}
          {doc.currentVersion && ` Version ${doc.currentVersion} is still searchable.`}
        </Alert>
      )}
      {current?.warning && <Alert tone="info">{current.warning}</Alert>}

      {doc.canManage && (
        <div className="flex flex-wrap gap-2">
          <ActionForm
            action={reindexDocument.bind(null, doc.id)}
            submitLabel="Re-index"
            variant="outline"
            inline
          />
          <ActionForm
            action={deleteDocument.bind(null, doc.id, orgSlug, collection.id)}
            submitLabel="Delete document"
            variant="destructive"
            confirm={`Delete “${doc.title}”? Every version, its text and its search index are removed. Earlier AI answers keep their citation numbers but lose the source.`}
            inline
          />
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Versions</CardTitle>
          <CardDescription>
            Only the current version is searchable. When a newer version finishes indexing, the
            older version&apos;s text leaves the index.
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {versions.map((v) => (
            <div
              key={v.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm"
            >
              <span className="font-medium">v{v.version}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {v.fileName} · {formatBytes(v.sizeBytes)}
                {v.pageCount ? ` · ${v.pageCount} pages` : ""}
                {v.chunkCount ? ` · ${v.chunkCount} sections` : ""}
                {v.embeddingModel
                  ? ` · vectors: ${v.embeddingModel}`
                  : v.indexedAt
                    ? " · keywords only"
                    : ""}
                {v.errorMessage && ` · ${v.errorMessage}`}
              </span>
              <StatusBadge tone={KNOWLEDGE_STATUS_TONE[v.status]}>{label(v.status)}</StatusBadge>
              <span className="text-xs text-muted-foreground">
                {v.createdByName ?? "—"} · {formatDateTime(v.createdAt)}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>

      {doc.canManage && (
        <Disclosure
          summary={
            doc.sourceKind === "article" ? "Edit the article (new version)" : "Upload a new version"
          }
        >
          <ActionForm
            action={addDocumentVersion.bind(null, doc.id)}
            submitLabel="Save new version"
            pendingLabel="Saving…"
          >
            {doc.sourceKind === "article" ? (
              <MarkdownField id="kv-markdown" defaultValue={articleText ?? ""} />
            ) : (
              <FileField id="kv-file" />
            )}
          </ActionForm>
        </Disclosure>
      )}

      {doc.canManage && (
        <Disclosure summary="Title and category">
          <ActionForm action={updateDocument.bind(null, doc.id)} submitLabel="Save">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Title" htmlFor="kd-title">
                <Input
                  id="kd-title"
                  name="title"
                  required
                  maxLength={200}
                  defaultValue={doc.title}
                />
              </Field>
              <CategorySelect id="kd-category" defaultValue={doc.category} />
            </div>
          </ActionForm>
        </Disclosure>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Indexed sections</CardTitle>
          <CardDescription>
            What the assistant can retrieve and cite{chunks.length >= 40 ? " (first 40 shown)" : ""}
            .
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {chunks.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing is indexed yet.</p>
          ) : (
            chunks.map((c) => (
              <div key={c.ordinal} className="rounded-md border border-border p-3">
                <p className="mb-1 text-xs text-muted-foreground">
                  #{c.ordinal + 1}
                  {c.heading && ` · ${c.heading}`}
                  {c.page && ` · page ${c.page}`} · ~{c.tokenCount} tokens
                  {!c.embedded && " · keywords only"}
                </p>
                <p className="text-sm whitespace-pre-wrap">{c.content}</p>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Indexing history</CardTitle>
        </CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {jobs.map((j) => (
            <div
              key={j.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2 text-sm"
            >
              <span className="flex-1">
                {j.reason === "reindex" ? "Re-index" : "Upload"} · {label(j.stage)} · {j.progress}%
                {j.attempts > 1 && ` · ${j.attempts} attempts`}
                {j.errorMessage && (
                  <span className="text-muted-foreground"> · {j.errorMessage}</span>
                )}
              </span>
              <StatusBadge
                tone={
                  j.status === "succeeded" ? "success" : j.status === "failed" ? "error" : "info"
                }
              >
                {label(j.status)}
              </StatusBadge>
              <span className="text-xs text-muted-foreground">{formatDateTime(j.createdAt)}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
