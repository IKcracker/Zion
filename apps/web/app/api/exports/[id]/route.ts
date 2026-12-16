import { idSchema } from "@zion/validators";
import { getAccessToken } from "@/lib/api";
import { apiBaseUrl } from "@/lib/env";

/**
 * Downloads a data export (ZION-110). The browser never holds an API token: this handler forwards
 * the signed-in user's session and the API decides (the requester for account exports, an owner
 * for organisation exports). A cross-site GET can start a download but cannot read it.
 */
const error = (status: number, message: string) =>
  Response.json({ error: { code: "NOT_FOUND", message } }, { status });

export async function GET(_request: Request, ctx: RouteContext<"/api/exports/[id]">) {
  const { id } = await ctx.params;
  if (!idSchema.safeParse(id).success) return error(404, "Export not found.");
  const token = await getAccessToken();
  if (!token) return error(401, "Your session has ended. Sign in again.");

  let upstream: Response;
  try {
    upstream = await fetch(`${apiBaseUrl()}/api/v1/data-exports/${id}/download`, {
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
    });
  } catch {
    return error(503, "The Zion API is unreachable. Try again shortly.");
  }
  if (!upstream.ok || !upstream.body) {
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { "content-type": upstream.headers.get("content-type") ?? "application/json" },
    });
  }
  return new Response(upstream.body, {
    headers: {
      "content-type": "application/gzip",
      "content-disposition":
        upstream.headers.get("content-disposition") ??
        `attachment; filename="zion-export-${id}.json.gz"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
