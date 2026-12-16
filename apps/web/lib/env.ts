/**
 * Web environment. Only NEXT_PUBLIC_* values may reach the browser; the Supabase anon key is
 * public by design (RLS + the API enforce access). Service-role keys never belong here.
 */
export function supabaseEnv(): { url: string; anonKey: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && anonKey ? { url, anonKey } : null;
}

export const apiBaseUrl = () => process.env.ZION_API_URL ?? "http://localhost:4000";

/** Absolute origin for auth e-mail links (sign-up confirmation, password reset). */
export const siteUrl = () => process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

/** Only same-site relative paths are allowed as post-auth redirects (prevents open redirects). */
export function safeNext(value: unknown, fallback = "/workspaces"): string {
  return typeof value === "string" && /^\/(?!\/)[\w\-./?=&%]*$/.test(value) ? value : fallback;
}

/** Address external systems use to reach the API (webhooks); the internal URL when unset. */
export const publicApiUrl = () =>
  (process.env.ZION_PUBLIC_API_URL ?? apiBaseUrl()).replace(/\/+$/, "");
