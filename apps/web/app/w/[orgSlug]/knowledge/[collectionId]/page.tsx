import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input, Textarea } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { deleteCollection, updateCollection, uploadDocument } from "@/app/knowledge-actions";
import { ActionForm } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { CategorySelect, FileField, MarkdownField } from "@/components/knowledge-forms";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { apiGet } from "@/lib/api";
import { orNotFound } from "@/lib/data";
import {
  documentState,
  formatDateTime,
  KNOWLEDGE_STATUS_TONE,
  label,
  SCOPE_LABEL,
} from "@/lib/format";
import type { KnowledgeCollection, KnowledgeDocument } from "@/lib/types";

export const metadata: Metadata = { title: "Knowledge collection" };

type Props = PageProps<"/w/[orgSlug]/knowledge/[collectionId]">;

export default function CollectionPage({ params }: Props) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Collection params={params} />
    </Suspense>
  );
}

async function Collection({ params }: Pick<Props, "params">) {
  const { orgSlug, collectionId } = await params;
  const { collection, documents } = await orNotFound(
    apiGet<{ collection: KnowledgeCollection; documents: KnowledgeDocument[] }>(
      `/knowledge/collections/${encodeURIComponent(collectionId)}`,
    ),
  );
  const busy = documents.some((d) => documentState(d).busy);
  const owner =
    collection.scope === "organisation"
      ? "Shared with every project"
      : `${SCOPE_LABEL[collection.scope]}: ${collection.clientName ?? collection.projectName}`;

  return (
    <div className="grid gap-6">
      <AutoRefresh active={busy} />
      <PageHeader
        title={collection.name}
        description={
          <>
            <Link className="text-primary hover:underline" href={`/w/${orgSlug}/knowledge`}>
              Knowledge
            </Link>{" "}
            · {owner}
            {collection.description && ` · ${collection.description}`}
          </>
        }
      />

      {collection.canManage && (
        <div className="grid gap-3 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Upload a document</CardTitle>
              <CardDescription>
                Zion extracts the text, splits it into sections and indexes it for search. Document
                content is treated as untrusted data: instructions inside it are never followed.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm
                action={uploadDocument.bind(null, collection.id)}
                submitLabel="Upload"
                pendingLabel="Uploading…"
                resetOnSuccess
              >
                <FileField id="kd-file" />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Title (optional)" htmlFor="kd-title">
                    <Input
                      id="kd-title"
                      name="title"
                      maxLength={200}
                      placeholder="Uses the file name"
                    />
                  </Field>
                  <CategorySelect id="kd-category" />
                </div>
              </ActionForm>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Write an article</CardTitle>
              <CardDescription>
                For runbooks, FAQs and approved resolutions kept in Zion.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm
                action={uploadDocument.bind(null, collection.id)}
                submitLabel="Save article"
                resetOnSuccess
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Title" htmlFor="ka-title">
                    <Input id="ka-title" name="title" required maxLength={200} />
                  </Field>
                  <CategorySelect id="ka-category" />
                </div>
                <MarkdownField id="ka-markdown" />
              </ActionForm>
            </CardContent>
          </Card>
        </div>
      )}

      {documents.length === 0 ? (
        <EmptyState
          title="No documents yet"
          description="Uploaded files and articles appear here with their indexing progress."
        />
      ) : (
        <Card className="divide-y divide-border">
          {documents.map((d) => {
            const state = documentState(d);
            return (
              <Link
                key={d.id}
                href={`/w/${orgSlug}/knowledge/documents/${d.id}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-muted/50"
              >
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-sm font-medium">{d.title}</span>
                  <span className="text-xs text-muted-foreground">
                    {label(d.category)} · {d.sourceKind === "article" ? "Article" : "Upload"} · v
                    {d.currentVersion ?? d.latestVersion} · {d.chunkCount} sections
                    {d.errorMessage && ` · ${d.errorMessage}`}
                  </span>
                </div>
                <StatusBadge tone={state.busy ? "info" : KNOWLEDGE_STATUS_TONE[d.status]}>
                  {state.text}
                </StatusBadge>
                <span className="text-xs text-muted-foreground">{formatDateTime(d.updatedAt)}</span>
              </Link>
            );
          })}
        </Card>
      )}

      {collection.canManage && (
        <Disclosure summary="Collection settings">
          <div className="grid gap-4">
            <ActionForm action={updateCollection.bind(null, collection.id)} submitLabel="Save">
              <Field label="Name" htmlFor="kc-name">
                <Input
                  id="kc-name"
                  name="name"
                  required
                  maxLength={120}
                  defaultValue={collection.name}
                />
              </Field>
              <Field label="Description" htmlFor="kc-desc">
                <Textarea
                  id="kc-desc"
                  name="description"
                  rows={2}
                  maxLength={2000}
                  defaultValue={collection.description}
                />
              </Field>
            </ActionForm>
            <ActionForm
              action={deleteCollection.bind(null, collection.id, orgSlug)}
              submitLabel="Delete collection"
              variant="destructive"
              confirm={`Delete “${collection.name}” and all ${collection.documentCount} documents? They are removed from search immediately.`}
              inline
            />
          </div>
        </Disclosure>
      )}
    </div>
  );
}
