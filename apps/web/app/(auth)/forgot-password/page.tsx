import { Field, Input } from "@zion/ui/components/form";
import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { AuthCard } from "@/components/auth-card";
import { requestPasswordReset } from "../actions";

export const metadata: Metadata = { title: "Reset password" };

export default function ForgotPasswordPage() {
  return (
    <AuthCard
      title="Reset your password"
      description="We will email you a link to choose a new password."
      footer={
        <Link className="text-primary hover:underline" href="/login">
          Back to sign in
        </Link>
      }
    >
      <ActionForm
        action={requestPasswordReset}
        submitLabel="Send reset link"
        pendingLabel="Sending…"
      >
        <Field label="Email" htmlFor="email">
          <Input id="email" name="email" type="email" autoComplete="email" required />
        </Field>
      </ActionForm>
    </AuthCard>
  );
}
