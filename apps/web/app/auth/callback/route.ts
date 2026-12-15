import type { EmailOtpType } from "@supabase/supabase-js";
import { type NextRequest, NextResponse } from "next/server";
import { safeNext } from "@/lib/env";
import { createSupabase } from "@/lib/supabase/server";

/**
 * Landing point for Supabase e-mail links (sign-up confirmation, password recovery).
 * Supports both the PKCE `code` flow and `token_hash` templates.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const next = safeNext(searchParams.get("next"));
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;

  try {
    const supabase = await createSupabase();
    const { error } = code
      ? await supabase.auth.exchangeCodeForSession(code)
      : tokenHash && type
        ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type })
        : { error: new Error("Missing code") };
    if (!error) return NextResponse.redirect(new URL(next, origin));
  } catch {
    // fall through to the error page
  }
  return NextResponse.redirect(new URL("/login?error=link", origin));
}
