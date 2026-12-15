import { idSchema } from "@zion/validators";
import { getAccessToken } from "@/lib/api";
import { apiBaseUrl } from "@/lib/env";

/**
 * Streams an AI reply to the browser (ZION-048). The browser never holds an API token: this
 * handler forwards the request with the signed-in user's server-side session, and the API
 * re-checks everything (membership, conversation ownership, budget, tool policy).
 *
 * Unlike Server Actions, Route Handlers have no built-in CSRF protection, so cross-site requests
 * are refused here: the Origin must match and the body must be JSON (which a cross-site form
 * cannot send without a CORS preflight, and this route answers no preflight).
 */
const MAX_BODY_BYTES = 1024 * 1024;

const error = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status });

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/conversations/[id]/messages">,
) {
  const { id } = await ctx.params;
  if (!idSchema.safeParse(id).success) return error(404, "NOT_FOUND", "Conversation not found.");

  if (!sameOrigin(request)) return error(403, "FORBIDDEN", "Cross-site requests are not allowed.");
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return error(415, "BAD_REQUEST", "Send the message as JSON.");
  }

  const token = await getAccessToken();
  if (!token) return error(401, "UNAUTHENTICATED", "Your session has ended. Sign in again.");

  const body = await request.text();
  if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) {
    return error(413, "BAD_REQUEST", "The message and its attachments are too large.");
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${apiBaseUrl()}/api/v1/conversations/${id}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body,
      cache: "no-store",
      // Closing the page aborts the upstream request; the API then stops the reply.
      signal: request.signal,
    });
  } catch {
    return error(503, "SERVICE_UNAVAILABLE", "The Zion API is unreachable. Try again shortly.");
  }

  if (!upstream.ok || !upstream.body) {
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { "content-type": upstream.headers.get("content-type") ?? "application/json" },
    });
  }
  return new Response(upstream.body, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
