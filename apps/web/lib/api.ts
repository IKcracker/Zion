import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { apiBaseUrl } from "./env";
import { AuthNotConfiguredError, createSupabase } from "./supabase/server";

export interface FieldIssue {
  path: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
  get fieldIssues(): FieldIssue[] {
    return Array.isArray(this.details) ? (this.details as FieldIssue[]) : [];
  }
}

/** The caller's access token, read once per request. The API verifies it; we never trust it here. */
export const getAccessToken = cache(async (): Promise<string | null> => {
  try {
    const supabase = await createSupabase();
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch (error) {
    if (error instanceof AuthNotConfiguredError) return null;
    throw error;
  }
});

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
interface Envelope<T> {
  data: T;
  meta?: { nextCursor?: string | null };
}

/**
 * Calls the Zion API as the signed-in user. All authorisation happens in the API (plus RLS);
 * the web tier only forwards the user's own token. A missing/expired session redirects to login.
 */
export async function api<T>(method: Method, path: string, body?: unknown): Promise<Envelope<T>> {
  const token = await getAccessToken();
  if (!token) redirect("/login");
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl()}/api/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ApiError(
      503,
      "SERVICE_UNAVAILABLE",
      "The Zion API is unreachable. Try again shortly.",
    );
  }
  if (response.status === 401) redirect("/login");
  if (response.status === 204) return { data: undefined as T };
  const json = (await response.json().catch(() => null)) as
    (Envelope<T> & { error?: { code: string; message: string; details?: unknown } }) | null;
  if (!response.ok || !json) {
    const error = json?.error;
    throw new ApiError(
      response.status,
      error?.code ?? "INTERNAL_ERROR",
      error?.message ?? "Something went wrong.",
      error?.details,
    );
  }
  return json;
}

export const apiGet = async <T>(path: string) => (await api<T>("GET", path)).data;

export const qs = (params: Record<string, string | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  const text = search.toString();
  return text ? `?${text}` : "";
};

/** Public, unauthenticated reads (plans, platform status). Null when the API cannot answer. */
export async function publicGet<T>(path: string): Promise<T | null> {
  try {
    const response = await fetch(`${apiBaseUrl()}/api/v1${path}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return null;
    return ((await response.json()) as Envelope<T>).data;
  } catch {
    return null;
  }
}
