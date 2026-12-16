/** Errors from an integration call, with a message that is safe to show and store. */
export class IntegrationError extends Error {
  override name = "IntegrationError";
  constructor(
    message: string,
    readonly status: number | null = null,
    /** True when the remote side may have applied the change (unknown outcome). */
    readonly uncertain = false,
  ) {
    super(message);
  }
}

export interface HttpOptions {
  /** Injected in tests; defaults to global fetch. Hosts are fixed per integration (D-042). */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

/** JSON request with a timeout and a response size cap. Network failures after sending a write are "uncertain". */
export async function requestJson<T>(
  url: string,
  init: RequestInit & { write?: boolean },
  options: HttpOptions,
  label: string,
): Promise<{ status: number; body: T | null }> {
  const doFetch = options.fetch ?? fetch;
  let response: Response;
  try {
    response = await doFetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
    });
  } catch {
    throw new IntegrationError(`${label} did not respond.`, null, init.write === true);
  }
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) {
    throw new IntegrationError(`${label} returned too much data.`, response.status);
  }
  let body: T | null = null;
  if (text) {
    try {
      body = JSON.parse(text) as T;
    } catch {
      body = null;
    }
  }
  return { status: response.status, body };
}

export const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
export const fromBase64 = (text: string) => Buffer.from(text, "base64").toString("utf8");

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Plain text from simple HTML (ticket descriptions): line breaks kept, tags removed, entities decoded. */
export function htmlToText(html: string): string {
  return html
    .replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6])\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
