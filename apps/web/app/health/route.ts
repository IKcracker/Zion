/** Liveness probe for the web frontend (load balancers, uptime checks). */
export function GET() {
  return Response.json({ data: { service: "web", status: "ok" } });
}
