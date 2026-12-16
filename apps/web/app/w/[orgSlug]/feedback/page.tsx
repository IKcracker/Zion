import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { Skeleton } from "@zion/ui/components/states";
import type { Metadata } from "next";
import { Suspense } from "react";
import { sendFeedback } from "@/app/commercial-actions";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/page";
import { getWorkspace } from "@/lib/data";

export const metadata: Metadata = { title: "Feedback" };

type Props = PageProps<"/w/[orgSlug]/feedback">;

export default function FeedbackPage({ params }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Send feedback"
        description="Tell the Zion team what works, what does not and what you need. The team reads every message."
      />
      <Suspense fallback={<Skeleton className="h-72" />}>
        <FeedbackForm params={params} />
      </Suspense>
    </div>
  );
}

async function FeedbackForm({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>Your feedback</CardTitle>
        <CardDescription>
          Sent with your name and {org.name}. Do not include passwords, keys or client secrets.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ActionForm
          action={sendFeedback.bind(null, org.id)}
          submitLabel="Send feedback"
          resetOnSuccess
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Type" htmlFor="kind">
              <Select id="kind" name="kind" defaultValue="idea">
                <option value="bug">Something is broken</option>
                <option value="idea">Idea or request</option>
                <option value="praise">Something works well</option>
                <option value="other">Other</option>
              </Select>
            </Field>
            <Field label="How is Zion working for you?" htmlFor="rating">
              <Select id="rating" name="rating" defaultValue="">
                <option value="">No rating</option>
                <option value="5">5 · Very well</option>
                <option value="4">4</option>
                <option value="3">3</option>
                <option value="2">2</option>
                <option value="1">1 · Poorly</option>
              </Select>
            </Field>
          </div>
          <Field label="Message" htmlFor="message">
            <Textarea id="message" name="message" rows={6} required maxLength={4000} />
          </Field>
          <Field label="Where in Zion? (optional)" htmlFor="page" hint="A page name or link.">
            <Input id="page" name="page" maxLength={300} />
          </Field>
        </ActionForm>
      </CardContent>
    </Card>
  );
}
