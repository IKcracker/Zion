"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/lib/action-state";
import { publicGet } from "@/lib/api";
import { safeNext, siteUrl } from "@/lib/env";
import { AuthNotConfiguredError, createSupabase } from "@/lib/supabase/server";
import type { PlatformStatus } from "@/lib/types";

const email = z.email("Enter a valid email address.").trim().toLowerCase().max(254);
const password = z.string().min(8, "Use at least 8 characters.").max(72);

async function supabaseOrError() {
  try {
    return { supabase: await createSupabase() };
  } catch (error) {
    if (error instanceof AuthNotConfiguredError) return { error: error.message };
    throw error;
  }
}

const invalid = (error: z.ZodError): ActionState => ({
  error: error.issues[0]?.message ?? "Check your details.",
});

export async function signIn(_: ActionState | undefined, form: FormData): Promise<ActionState> {
  const parsed = z
    .object({ email, password: z.string().min(1, "Enter your password.") })
    .safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return invalid(parsed.error);
  const { supabase, error } = await supabaseOrError();
  if (!supabase) return { error };
  const result = await supabase.auth.signInWithPassword(parsed.data);
  // One message for every failure, so the form does not reveal which accounts exist.
  if (result.error) return { error: "Invalid email or password, or the email is not confirmed." };
  redirect(safeNext(form.get("next")));
}

export async function signUp(_: ActionState | undefined, form: FormData): Promise<ActionState> {
  const parsed = z
    .object({ fullName: z.string().trim().min(1, "Enter your name.").max(120), email, password })
    .safeParse({
      fullName: form.get("fullName"),
      email: form.get("email"),
      password: form.get("password"),
    });
  if (!parsed.success) return invalid(parsed.error);
  const { supabase, error } = await supabaseOrError();
  if (!supabase) return { error };
  const result = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { full_name: parsed.data.fullName },
      emailRedirectTo: `${siteUrl()}/auth/callback?next=${encodeURIComponent(safeNext(form.get("next")))}`,
    },
  });
  if (result.error) {
    // The private-beta gate (D-065) refuses the insert in the database; the auth server reports it
    // only as a database error, so check whether sign-up is invitation-only before saying so.
    if (result.error.status === 500 || /database error/i.test(result.error.message)) {
      const status = await publicGet<PlatformStatus>("/platform/status");
      if (status?.signupInviteOnly) {
        return {
          error:
            "Sign-up is by invitation during the private beta. Use the email address your invitation was sent to.",
        };
      }
    }
    return { error: result.error.message };
  }
  if (result.data.session) redirect(safeNext(form.get("next")));
  return { ok: true, message: "Check your inbox to confirm your email address, then sign in." };
}

export async function requestPasswordReset(
  _: ActionState | undefined,
  form: FormData,
): Promise<ActionState> {
  const parsed = email.safeParse(form.get("email"));
  if (!parsed.success) return invalid(parsed.error);
  const { supabase, error } = await supabaseOrError();
  if (!supabase) return { error };
  await supabase.auth.resetPasswordForEmail(parsed.data, {
    redirectTo: `${siteUrl()}/auth/callback?next=/account/password`,
  });
  // Same answer whether or not the account exists.
  return { ok: true, message: "If an account exists for that email, a reset link is on its way." };
}

export async function updatePassword(
  _: ActionState | undefined,
  form: FormData,
): Promise<ActionState> {
  const parsed = z
    .object({ password, confirm: z.string() })
    .refine((v) => v.password === v.confirm, "Passwords do not match.")
    .safeParse({ password: form.get("password"), confirm: form.get("confirm") });
  if (!parsed.success) return invalid(parsed.error);
  const { supabase, error } = await supabaseOrError();
  if (!supabase) return { error };
  const result = await supabase.auth.updateUser({ password: parsed.data.password });
  if (result.error) return { error: result.error.message };
  return { ok: true, message: "Password updated." };
}

export async function signOut(): Promise<void> {
  const { supabase } = await supabaseOrError();
  await supabase?.auth.signOut();
  redirect("/login");
}
