import "server-only";
import { createServerClient } from "@supabase/ssr";
import { io } from "next/cache";
import { cookies } from "next/headers";
import { supabaseEnv } from "../env";

export class AuthNotConfiguredError extends Error {
  constructor() {
    super("Authentication is not configured on this server.");
  }
}

/** Per-request Supabase client bound to the session cookies. Never reuse across requests. */
export async function createSupabase() {
  // Read the request first so callers are always dynamic, even when auth is not configured.
  const store = await cookies();
  // Supabase compares the session's expiry with the clock. With partial prefetching, cookies()
  // can resolve inside a runtime prerender, where reading the clock is an error; io() keeps
  // everything after it at request time (it resolves at once during a real request).
  await io();
  const env = supabaseEnv();
  if (!env) throw new AuthNotConfiguredError();
  return createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll(list) {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          // Server Components cannot write cookies; proxy.ts refreshes the session instead.
        }
      },
    },
  });
}
