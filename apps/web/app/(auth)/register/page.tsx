import { Field, Input } from "@zion/ui/components/form";
import { Alert, Skeleton } from "@zion/ui/components/states";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { AuthCard } from "@/components/auth-card";
import { publicGet } from "@/lib/api";
import { safeNext } from "@/lib/env";
import type { PlatformStatus } from "@/lib/types";
import { signUp } from "../actions";

export const metadata: Metadata = { title: "Create account" };

export default function RegisterPage({ searchParams }: PageProps<"/register">) {
  return (
    <AuthCard
      title="Create your Zion account"
      description="You can create an organisation or accept an invitation after signing up."
      footer={
        <>
          Already registered?{" "}
          <Link className="text-primary hover:underline" href="/login">
            Sign in
          </Link>
        </>
      }
    >
      <Suspense fallback={<Skeleton className="h-64" />}>
        <RegisterForm searchParams={searchParams} />
      </Suspense>
    </AuthCard>
  );
}

async function RegisterForm({ searchParams }: Pick<PageProps<"/register">, "searchParams">) {
  const [query, status] = await Promise.all([
    searchParams,
    publicGet<PlatformStatus>("/platform/status"),
  ]);
  const next = safeNext(query.next);
  return (
    <ActionForm action={signUp} submitLabel="Create account" pendingLabel="Creating…">
      {status?.signupInviteOnly && (
        <Alert tone="info">
          Zion is in private beta. Sign up with the email address your invitation was sent to.
        </Alert>
      )}
      <input type="hidden" name="next" value={next} />
      <Field label="Full name" htmlFor="fullName">
        <Input id="fullName" name="fullName" autoComplete="name" required maxLength={120} />
      </Field>
      <Field label="Work email" htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </Field>
      <Field label="Password" htmlFor="password" hint="At least 8 characters.">
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
        />
      </Field>
    </ActionForm>
  );
}
