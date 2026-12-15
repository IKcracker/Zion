import { Field, Input } from "@zion/ui/components/form";
import { Alert, Skeleton } from "@zion/ui/components/states";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { AuthCard } from "@/components/auth-card";
import { safeNext } from "@/lib/env";
import { signIn } from "../actions";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <AuthCard
      title="Sign in to Zion"
      footer={
        <>
          New here?{" "}
          <Link className="text-primary hover:underline" href="/register">
            Create an account
          </Link>
        </>
      }
    >
      <Suspense fallback={<Skeleton className="h-48" />}>
        <LoginForm searchParams={searchParams} />
      </Suspense>
    </AuthCard>
  );
}

async function LoginForm({ searchParams }: Pick<PageProps<"/login">, "searchParams">) {
  const params = await searchParams;
  const next = safeNext(params.next);
  return (
    <>
      {params.error === "link" && (
        <Alert>That link is invalid or has expired. Request a new one.</Alert>
      )}
      <ActionForm action={signIn} submitLabel="Sign in" pendingLabel="Signing in…">
        <input type="hidden" name="next" value={next} />
        <Field label="Email" htmlFor="email">
          <Input id="email" name="email" type="email" autoComplete="email" required />
        </Field>
        <Field label="Password" htmlFor="password">
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </Field>
        <Link href="/forgot-password" className="text-sm text-primary hover:underline">
          Forgot your password?
        </Link>
      </ActionForm>
    </>
  );
}
