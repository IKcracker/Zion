import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Chat } from "@/components/chat";
import { ListSkeleton, PageHeader } from "@/components/page";
import { getAiModels } from "@/lib/ai";
import { apiGet } from "@/lib/api";
import { getWorkspace, orNotFound } from "@/lib/data";
import type { ConversationDetail, ConversationHistory } from "@/lib/types";

export const metadata: Metadata = { title: "Conversation" };

type Props = PageProps<"/w/[orgSlug]/ai/[conversationId]">;

export default function ConversationPage({ params }: Props) {
  return (
    <Suspense fallback={<ListSkeleton rows={6} />}>
      <ConversationView params={params} />
    </Suspense>
  );
}

async function ConversationView({ params }: Pick<Props, "params">) {
  const { orgSlug, conversationId } = await params;
  const org = await getWorkspace(orgSlug);
  const id = encodeURIComponent(conversationId);
  const [conversation, history, models] = await Promise.all([
    orNotFound(apiGet<ConversationDetail>(`/conversations/${id}`)),
    orNotFound(apiGet<ConversationHistory>(`/conversations/${id}/messages`)),
    getAiModels(org.id),
  ]);

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-2">
      <PageHeader
        title={conversation.title}
        description={
          <>
            <Link
              className="hover:underline"
              href={`/w/${org.slug}/projects/${conversation.projectId}`}
            >
              {conversation.projectCode} · {conversation.projectName}
            </Link>
            {conversation.environmentName && ` · ${conversation.environmentName}`}
            {" · "}
            <Link className="hover:underline" href={`/w/${org.slug}/ai`}>
              All conversations
            </Link>
          </>
        }
      />
      <Chat
        orgSlug={org.slug}
        conversation={conversation}
        history={history}
        models={models.filter((m) => m.usable)}
      />
    </div>
  );
}
