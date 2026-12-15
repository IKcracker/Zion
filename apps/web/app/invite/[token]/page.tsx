import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Skeleton } from "@zion/ui/components/states";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { acceptInvitation } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { AppFrame } from "@/components/app-frame";
import { getAccessToken } from "@/lib/api";
import { getMe } from "@/lib/data";

export const metadata: Metadata = { title: "Accept invitation" };

export default function InvitePage({ params }: PageProps<"/invite/[token]">) {
  return (
    <Suspense fallback={<Skeleton className="m-8 h-48" />}>
      <Invite params={params} />
    </Suspense>
  );
}

async function Invite({ params }: Pick<PageProps<"/invite/[token]">, "params">) {
  const { token } = await params;
  const path = `/invite/${encodeURIComponent(token)}`;

  // Signed-out visitors sign in (or register) first, then come straight back here.
  if (!(await getAccessToken())) {
    return (
      <main className="mx-auto w-full max-w-md px-4 py-16">
        <Card>
          <CardHeader>
            <CardTitle>You have been invited to Zion</CardTitle>
            <CardDescription>
              Sign in or create an account with the invited email address.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex gap-3">
            <Link
              className="text-sm text-primary hover:underline"
              href={`/login?next=${encodeURIComponent(path)}`}
            >
              Sign in
            </Link>
            <Link
              className="text-sm text-primary hover:underline"
              href={`/register?next=${encodeURIComponent(path)}`}
            >
              Create account
            </Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  const { profile } = await getMe();
  return (
    <AppFrame>
      <Card className="mx-auto max-w-md">
        <CardHeader>
          <CardTitle>Join the organisation</CardTitle>
          <CardDescription>
            You are signed in as {profile.email}. The invitation must have been sent to this
            address.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm
            action={acceptInvitation.bind(null, token)}
            submitLabel="Accept invitation"
            pendingLabel="Joining…"
          />
        </CardContent>
      </Card>
    </AppFrame>
  );
}
