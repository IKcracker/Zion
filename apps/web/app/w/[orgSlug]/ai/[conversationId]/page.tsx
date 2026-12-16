import { Skeleton } from "@zion/ui/components/states";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ConversationContext } from "@/components/ai-context";
import { AiWorkspaceFrame, ConversationRail } from "@/components/ai-workspace";
import { Chat } from "@/components/chat";
import { getAiModels } from "@/lib/ai";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace, orNotFound } from "@/lib/data";
import type { Conversation, ConversationDetail, ConversationHistory } from "@/lib/types";

export const metadata: Metadata = { title: "Conversation" };

type Props = PageProps<"/w/[orgSlug]/ai/[conversationId]">;

export default function ConversationPage({ params }: Props) {
  return (
    <Suspense
      fallback={
        <div className="grid gap-4">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-64" />
        </div>
      }
    >
      <ConversationView params={params} />
    </Suspense>
  );
}

async function ConversationView({ params }: Pick<Props, "params">) {
  const { orgSlug, conversationId } = await params;
  const org = await getWorkspace(orgSlug);
  const id = encodeURIComponent(conversationId);
  const [conversation, history, models, conversations] = await Promise.all([
    orNotFound(apiGet<ConversationDetail>(`/conversations/${id}`)),
    orNotFound(apiGet<ConversationHistory>(`/conversations/${id}/messages`)),
    getAiModels(org.id),
    apiGet<Conversation[]>(`/conversations${qs({ organisationId: org.id })}`).catch(() => []),
  ]);

  return (
    <AiWorkspaceFrame
      rail={
        <ConversationRail
          orgSlug={org.slug}
          conversations={conversations.map((c) => ({
            id: c.id,
            title: c.title,
            projectCode: c.projectCode,
            lastMessageAt: c.lastMessageAt,
            createdAt: c.createdAt,
          }))}
        />
      }
      heading={
        <div className="flex min-w-0 items-baseline gap-2">
          <h1 className="truncate text-sm font-medium">{conversation.title}</h1>
          <Link
            className="hidden shrink-0 truncate text-xs text-muted-foreground hover:text-foreground sm:inline"
            href={`/w/${org.slug}/projects/${conversation.projectId}`}
          >
            {conversation.projectCode} · {conversation.projectName}
            {conversation.environmentName && ` · ${conversation.environmentName}`}
          </Link>
        </div>
      }
      context={
        <ConversationContext orgSlug={org.slug} conversation={conversation} history={history} />
      }
    >
      <Chat
        orgSlug={org.slug}
        conversation={conversation}
        history={history}
        models={models.filter((m) => m.usable)}
      />
    </AiWorkspaceFrame>
  );
}
