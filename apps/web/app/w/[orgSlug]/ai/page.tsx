import { can } from "@zion/auth/permissions";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Checkbox, Field, Input, Select } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createConversation } from "@/app/ai-actions";
import { ActionForm } from "@/components/action-form";
import { ScopePicker } from "@/components/mcp-forms";
import { ListSkeleton, PageHeader } from "@/components/page";
import { ScopeNotice } from "@/components/scope-notice";
import { getAiModels, getConversationScopes } from "@/lib/ai";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { formatDateTime } from "@/lib/format";
import { getScope } from "@/lib/scope";
import { inScope } from "@/lib/scope-shared";
import type { Conversation } from "@/lib/types";

export const metadata: Metadata = { title: "AI workspace" };

type Props = PageProps<"/w/[orgSlug]/ai">;

export default function AiPage({ params, searchParams }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="AI workspace"
        description="Project-scoped conversations. The assistant sees only the project you choose, and every tool call goes through Zion's policy engine."
        actions={
          <Suspense>
            <HeaderLinks params={params} />
          </Suspense>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <Conversations params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function HeaderLinks({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  return (
    <div className="flex gap-4 text-sm">
      <Link className="link" href={`/w/${orgSlug}/usage`}>
        Usage →
      </Link>
      {can(org.role, "credentials.manage") && (
        <Link className="link" href={`/w/${orgSlug}/ai/settings`}>
          AI settings →
        </Link>
      )}
    </div>
  );
}

async function Conversations({ params, searchParams }: Props) {
  const { orgSlug } = await params;
  const { archived } = await searchParams;
  const showArchived = archived === "true";
  const org = await getWorkspace(orgSlug);
  const mayChat = can(org.role, "ai.chat");
  const [all, models, scopes, scope] = await Promise.all([
    apiGet<Conversation[]>(
      `/conversations${qs({ organisationId: org.id, archived: showArchived ? "true" : undefined })}`,
    ),
    mayChat ? getAiModels(org.id) : Promise.resolve([]),
    mayChat ? getConversationScopes(org.id) : Promise.resolve([]),
    getScope(org.id),
  ]);
  const conversations = all.filter((c) => inScope(scope, c));
  // A new conversation starts in the header's project, with its environment's tools if one is set.
  const newScope = scope.projectId ? `${scope.projectId}:${scope.environmentId ?? ""}` : "";
  const usable = models.filter((m) => m.usable);
  const defaultModel = usable.find((m) => m.isDefault) ?? usable[0];

  return (
    <div className="grid gap-6">
      {mayChat &&
        (usable.length === 0 ? (
          <EmptyState
            title="No AI model is set up yet"
            description={
              can(org.role, "credentials.manage") ? (
                <>
                  Add an AI provider and its API key in{" "}
                  <Link className="link" href={`/w/${org.slug}/ai/settings`}>
                    AI settings
                  </Link>
                  .
                </>
              ) : (
                "Ask an organisation owner or admin to add an AI provider."
              )
            }
          />
        ) : scopes.length === 0 ? (
          <EmptyState
            title="No projects available"
            description="Conversations belong to a project. Create a project, or ask to be assigned to one."
          />
        ) : (
          <Card id="new" className="scroll-mt-20">
            <CardHeader>
              <CardTitle>New conversation</CardTitle>
              <CardDescription>
                Choose a project. Pick an environment to let the assistant use that
                environment&apos;s approved MCP tools. Conversations are private unless you share
                them.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm
                action={createConversation.bind(null, org.slug)}
                submitLabel="Start conversation"
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <ScopePicker
                    groups={scopes}
                    defaultValue={newScope}
                    label="Project and tools"
                    placeholder="Choose a project…"
                  />
                  <Field label="Model" htmlFor="ai-model">
                    <Select id="ai-model" name="modelId" defaultValue={defaultModel?.id}>
                      {usable.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.providerName} · {m.displayName}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Title (optional)" htmlFor="ai-title">
                    <Input
                      id="ai-title"
                      name="title"
                      maxLength={200}
                      placeholder="New conversation"
                    />
                  </Field>
                  <div className="grid content-end gap-2 pb-1 text-sm">
                    <label className="flex items-center gap-2">
                      <Checkbox name="toolsEnabled" defaultChecked /> Allow MCP tools (when an
                      environment is chosen)
                    </label>
                    <label className="flex items-center gap-2">
                      <Checkbox name="visibility" value="project" /> Share with the project team
                      (read-only)
                    </label>
                  </div>
                </div>
              </ActionForm>
            </CardContent>
          </Card>
        ))}

      <div className="grid gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">
            {showArchived ? "Archived conversations" : "Conversations"}
          </h2>
          <Link
            className="text-xs link"
            href={`/w/${org.slug}/ai${showArchived ? "" : "?archived=true"}`}
          >
            {showArchived ? "Show active" : "Show archived"}
          </Link>
        </div>
        <ScopeNotice
          scope={scope}
          organisationId={org.id}
          shown={conversations.length}
          total={all.length}
          noun="conversations"
        />
        {conversations.length === 0 ? (
          <EmptyState
            title={
              showArchived
                ? "No archived conversations"
                : scope.project
                  ? `No conversations in ${scope.project.name}`
                  : "No conversations yet"
            }
            description="Conversations you start, and ones teammates share with your projects, appear here."
          />
        ) : (
          <Card className="divide-y divide-border">
            {conversations.map((c) => (
              <Link
                key={c.id}
                href={`/w/${org.slug}/ai/${c.id}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-muted/50"
              >
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-sm font-medium">{c.title}</span>
                  <span className="text-xs text-muted-foreground">
                    {c.projectCode} · {c.projectName}
                    {c.environmentName && ` · ${c.environmentName}`} · {c.modelName}
                  </span>
                </div>
                {!c.isOwner && (
                  <span className="text-xs text-muted-foreground">
                    Shared by {c.createdByName ?? "a teammate"}
                  </span>
                )}
                {c.isOwner && c.visibility === "project" && (
                  <StatusBadge tone="info">Shared</StatusBadge>
                )}
                <span className="text-xs text-muted-foreground">
                  {formatDateTime(c.lastMessageAt ?? c.createdAt)}
                </span>
              </Link>
            ))}
          </Card>
        )}
      </div>
    </div>
  );
}
