import { createHmac, createPublicKey, timingSafeEqual, verify, type JsonWebKey } from "node:crypto";
import { z } from "zod";

import { htmlToText, type HttpOptions } from "./http";
import { zohoHosts, type ZohoDataCentre } from "./zoho";

/**
 * Webhook verification and normalisation (ZION-071, D-043). Every check fails closed and compares
 * secrets in constant time. Parsers return plain ticket data; routing and storage happen elsewhere.
 */

export const TICKET_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

export interface NormalisedTicket {
  externalId: string;
  externalNumber?: string;
  externalUrl?: string;
  subject: string;
  description: string;
  priority?: TicketPriority;
  reporterName?: string;
  reporterEmail?: string;
  reportedAt?: string;
  /** Routing hints (D-043). */
  fields: { department?: string; labels?: string[]; projectCode?: string };
}

/** Keeps an outside link only when it is http(s); anything else is dropped at ingest (D-070). */
export function webLink(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? url : undefined;
  } catch {
    return undefined;
  }
}

export type WebhookEvent =
  | { kind: "ticket"; ticket: NormalisedTicket }
  | { kind: "status"; externalId: string; status: "open" | "closed" }
  | { kind: "ignore"; reason: string };

export class WebhookError extends Error {
  override name = "WebhookError";
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

const hmacHex = (secret: string, data: Buffer | string) =>
  createHmac("sha256", secret).update(data).digest("hex");

// ───────────────────────────── Generic signed webhook ─────────────────────────────

export const GENERIC_TOLERANCE_SECONDS = 300;

/** The header value a sender puts in `X-Zion-Signature`. */
export function signGenericWebhook(secret: string, timestamp: string, body: Buffer | string) {
  return `sha256=${hmacHex(secret, Buffer.concat([Buffer.from(`${timestamp}.`), Buffer.from(body)]))}`;
}

export function verifyGenericWebhook(input: {
  secret: string;
  body: Buffer;
  signature: string | undefined;
  timestamp: string | undefined;
  nowSeconds?: number;
}): void {
  const ts = Number(input.timestamp);
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!input.signature || !Number.isInteger(ts)) throw new WebhookError("Missing signature.");
  if (Math.abs(now - ts) > GENERIC_TOLERANCE_SECONDS) throw new WebhookError("Stale timestamp.");
  if (!safeEqual(input.signature, signGenericWebhook(input.secret, String(ts), input.body))) {
    throw new WebhookError("Bad signature.");
  }
}

const genericTicketSchema = z.object({
  id: z.string().trim().min(1).max(200),
  number: z.string().trim().max(100).optional(),
  url: z.url().max(2000).optional(),
  subject: z.string().trim().min(1).max(300),
  description: z.string().max(50_000).default(""),
  priority: z.enum(TICKET_PRIORITIES).optional(),
  reporter: z
    .object({ name: z.string().max(200).optional(), email: z.email().max(320).optional() })
    .optional(),
  reportedAt: z.iso.datetime({ offset: true }).optional(),
  projectCode: z.string().trim().max(16).optional(),
  department: z.string().trim().max(200).optional(),
  labels: z.array(z.string().max(100)).max(50).optional(),
});

export function parseGenericWebhook(event: string | undefined, body: unknown): WebhookEvent {
  if (event && event !== "ticket.created") return { kind: "ignore", reason: `event ${event}` };
  const parsed = genericTicketSchema.safeParse(body);
  if (!parsed.success) throw new WebhookError("The payload is not a valid ticket.");
  const t = parsed.data;
  return {
    kind: "ticket",
    ticket: {
      externalId: t.id,
      externalNumber: t.number,
      externalUrl: webLink(t.url),
      subject: t.subject,
      description: t.description,
      priority: t.priority,
      reporterName: t.reporter?.name,
      reporterEmail: t.reporter?.email,
      reportedAt: t.reportedAt,
      fields: { projectCode: t.projectCode, department: t.department, labels: t.labels },
    },
  };
}

// ───────────────────────────── GitHub ─────────────────────────────

/** `X-Hub-Signature-256`: "sha256=" + HMAC-SHA256 of the raw body with the webhook secret. */
export function verifyGitHubWebhook(input: {
  secret: string;
  body: Buffer;
  signature: string | undefined;
}): void {
  if (!input.signature?.startsWith("sha256=")) throw new WebhookError("Missing signature.");
  if (!safeEqual(input.signature, `sha256=${hmacHex(input.secret, input.body)}`)) {
    throw new WebhookError("Bad signature.");
  }
}

interface GitHubIssuePayload {
  action?: string;
  issue?: {
    id?: number;
    number?: number;
    title?: string;
    body?: string | null;
    html_url?: string;
    created_at?: string;
    user?: { login?: string };
    labels?: { name?: string }[];
    pull_request?: unknown;
  };
}

/** Issues become tickets when opened; closing and reopening mirror the status (the issue is authoritative). */
export function parseGitHubWebhook(
  event: string | undefined,
  body: unknown,
  options: { label?: string } = {},
): WebhookEvent {
  if (event !== "issues") return { kind: "ignore", reason: `event ${event ?? "unknown"}` };
  const payload = body as GitHubIssuePayload;
  const issue = payload.issue;
  if (!issue || typeof issue.number !== "number" || issue.pull_request) {
    return { kind: "ignore", reason: "not an issue" };
  }
  const labels = (issue.labels ?? []).map((l) => l.name ?? "").filter(Boolean);
  if (options.label && !labels.includes(options.label)) {
    return { kind: "ignore", reason: "label filter" };
  }
  const externalId = String(issue.number);
  if (payload.action === "closed") return { kind: "status", externalId, status: "closed" };
  if (payload.action === "reopened") return { kind: "status", externalId, status: "open" };
  if (payload.action !== "opened") return { kind: "ignore", reason: `action ${payload.action}` };
  return {
    kind: "ticket",
    ticket: {
      externalId,
      externalNumber: `#${issue.number}`,
      externalUrl: webLink(issue.html_url),
      subject: (issue.title ?? "").slice(0, 300) || `Issue #${issue.number}`,
      description: (issue.body ?? "").slice(0, 50_000),
      reporterName: issue.user?.login,
      reportedAt: issue.created_at,
      fields: { labels },
    },
  };
}

// ───────────────────────────── Zoho Desk ─────────────────────────────

interface Jwks {
  keys: (JsonWebKey & { kid?: string })[];
}

const jwksCache = new Map<string, { keys: Jwks; fetchedAt: number }>();

async function loadJwks(url: string, options: HttpOptions, refresh: boolean): Promise<Jwks> {
  const cached = jwksCache.get(url);
  const age = cached ? Date.now() - cached.fetchedAt : Infinity;
  if (cached && age < 60 * 60 * 1000 && !(refresh && age > 60 * 1000)) return cached.keys;
  const response = await (options.fetch ?? fetch)(url, {
    redirect: "error",
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
  });
  if (!response.ok) throw new WebhookError("Zoho's signing keys are unavailable.");
  const keys = (await response.json()) as Jwks;
  if (!Array.isArray(keys?.keys)) throw new WebhookError("Zoho's signing keys are unavailable.");
  jwksCache.set(url, { keys, fetchedAt: Date.now() });
  return keys;
}

const b64url = (part: string) => Buffer.from(part, "base64url");

/** Zoho sends `exp`/`iat` documented as milliseconds; examples use seconds. Accept both. */
const toSeconds = (value: unknown) =>
  typeof value === "number" ? (value > 1e12 ? value / 1000 : value) : Number.NaN;

/**
 * `X-ZDesk-JWT` (RS256), verified against Zoho's published keys. `iss` must be
 * `orgId:<portal>` and `aud` `webhookId:<id>` of this integration, and the token must be current.
 */
export async function verifyZohoWebhook(input: {
  token: string | undefined;
  dataCentre: ZohoDataCentre;
  orgId: string;
  webhookId: string;
  nowSeconds?: number;
  http?: HttpOptions;
}): Promise<void> {
  const parts = input.token?.split(".") ?? [];
  if (parts.length !== 3) throw new WebhookError("Missing signature.");
  const [h, c, s] = parts as [string, string, string];
  let header: { alg?: string; kid?: string };
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(b64url(h).toString("utf8"));
    claims = JSON.parse(b64url(c).toString("utf8"));
  } catch {
    throw new WebhookError("Malformed token.");
  }
  if (header.alg !== "RS256") throw new WebhookError("Unexpected algorithm.");
  const url = `https://${zohoHosts(input.dataCentre).desk}/.well-known/jwks.json`;
  const http = input.http ?? {};
  let jwk = (await loadJwks(url, http, false)).keys.find((k) => k.kid === header.kid);
  jwk ??= (await loadJwks(url, http, true)).keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new WebhookError("Unknown signing key.");
  const key = createPublicKey({ key: jwk, format: "jwk" });
  if (!verify("RSA-SHA256", Buffer.from(`${h}.${c}`), key, b64url(s))) {
    throw new WebhookError("Bad signature.");
  }
  const now = input.nowSeconds ?? Date.now() / 1000;
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== `orgId:${input.orgId}`) throw new WebhookError("Wrong issuer.");
  if (!audience.includes(`webhookId:${input.webhookId}`)) throw new WebhookError("Wrong audience.");
  const exp = toSeconds(claims.exp);
  if (!(exp > now - 60)) throw new WebhookError("Expired token.");
}

interface ZohoEvent {
  eventType?: string;
  eventTime?: string;
  orgId?: string;
  payload?: {
    id?: string;
    ticketNumber?: string;
    subject?: string;
    description?: string | null;
    departmentId?: string;
    email?: string | null;
    webUrl?: string;
    priority?: string | null;
    createdTime?: string;
    contact?: { firstName?: string | null; lastName?: string | null; email?: string | null };
  };
}

const zohoPriority = (value: string | null | undefined): TicketPriority | undefined => {
  const v = value?.toLowerCase();
  return TICKET_PRIORITIES.find((p) => p === v);
};

/** Zoho delivers a JSON array of events; `Ticket_Add` events become tickets. */
export function parseZohoWebhook(body: unknown): { deliveryId: string; event: WebhookEvent }[] {
  if (!Array.isArray(body)) throw new WebhookError("The payload is not a list of events.");
  return (body as ZohoEvent[]).slice(0, 50).map((e, i) => {
    const deliveryId = `${e.eventType ?? "event"}:${e.payload?.id ?? i}:${e.eventTime ?? ""}`.slice(
      0,
      200,
    );
    if (e.eventType !== "Ticket_Add" || !e.payload?.id) {
      return { deliveryId, event: { kind: "ignore", reason: `event ${e.eventType ?? "unknown"}` } };
    }
    const p = e.payload;
    const name = [p.contact?.firstName, p.contact?.lastName].filter(Boolean).join(" ");
    return {
      deliveryId,
      event: {
        kind: "ticket",
        ticket: {
          externalId: p.id!,
          externalNumber: p.ticketNumber,
          externalUrl: webLink(p.webUrl),
          subject: (p.subject ?? "").slice(0, 300) || `Ticket ${p.ticketNumber ?? p.id}`,
          description: htmlToText(p.description ?? "").slice(0, 50_000),
          priority: zohoPriority(p.priority),
          reporterName: name || undefined,
          reporterEmail: p.email ?? p.contact?.email ?? undefined,
          reportedAt: p.createdTime,
          fields: { department: p.departmentId },
        },
      },
    };
  });
}

// ───────────────────────────── Routing ─────────────────────────────

export interface RouteRule {
  id: string;
  matchField: "any" | "email_domain" | "department" | "label" | "project_code";
  matchValue: string;
  projectId: string;
  environmentId: string | null;
}

/** First matching rule by position wins; no rule means triage (never guessed). */
export function matchRoute(
  rules: RouteRule[],
  ticket: NormalisedTicket,
  projectCodes: Map<string, string>,
): { projectId: string; environmentId: string | null } | null {
  const domain = ticket.reporterEmail?.split("@")[1]?.toLowerCase();
  for (const rule of rules) {
    const value = rule.matchValue.toLowerCase();
    const hit =
      rule.matchField === "any" ||
      (rule.matchField === "email_domain" && domain === value) ||
      (rule.matchField === "department" && ticket.fields.department?.toLowerCase() === value) ||
      (rule.matchField === "label" &&
        (ticket.fields.labels ?? []).some((l) => l.toLowerCase() === value)) ||
      (rule.matchField === "project_code" && ticket.fields.projectCode?.toLowerCase() === value);
    if (hit) return { projectId: rule.projectId, environmentId: rule.environmentId };
  }
  // A project code sent by the source names the project explicitly.
  const code = ticket.fields.projectCode?.toUpperCase();
  const byCode = code ? projectCodes.get(code) : undefined;
  return byCode ? { projectId: byCode, environmentId: null } : null;
}
