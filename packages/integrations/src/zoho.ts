import { z } from "zod";

import { escapeHtml, IntegrationError, requestJson, type HttpOptions } from "./http";

/**
 * Zoho Desk client (ZION-070). Hosts are fixed per data centre (D-042): OAuth refresh against
 * Zoho Accounts (`POST /oauth/v2/token`), then Desk API calls with
 * `Authorization: Zoho-oauthtoken <token>` and the portal's `orgId` header.
 * Only the US hosts were confirmed in Zoho's documentation; the others follow the documented
 * Accounts host pattern.
 */
export const ZOHO_DATA_CENTRES = ["us", "eu", "in", "au", "jp", "ca", "sa", "uk"] as const;
export type ZohoDataCentre = (typeof ZOHO_DATA_CENTRES)[number];

const DOMAINS: Record<ZohoDataCentre, string> = {
  us: "zoho.com",
  eu: "zoho.eu",
  in: "zoho.in",
  au: "zoho.com.au",
  jp: "zoho.jp",
  ca: "zohocloud.ca",
  sa: "zoho.sa",
  uk: "zoho.uk",
};

export function zohoHosts(dc: ZohoDataCentre) {
  return { accounts: `accounts.${DOMAINS[dc]}`, desk: `desk.${DOMAINS[dc]}` };
}

export const zohoCredentialSchema = z.object({
  clientId: z.string().trim().min(1).max(200),
  clientSecret: z.string().trim().min(1).max(200),
  refreshToken: z.string().trim().min(1).max(500),
});
export type ZohoCredential = z.infer<typeof zohoCredentialSchema>;

export const zohoConfigSchema = z.object({
  dataCentre: z.enum(ZOHO_DATA_CENTRES).default("us"),
  orgId: z
    .string()
    .trim()
    .regex(/^\d{1,30}$/, "Use the numeric portal (organisation) ID."),
  webhookId: z
    .string()
    .trim()
    .regex(/^\d{1,30}$/, "Use the numeric webhook ID.")
    .optional(),
  /** comment: private comment for the agent to send (default) · reply: email reply via sendReply. */
  delivery: z.enum(["comment", "reply"]).default("comment"),
  fromAddress: z.email().max(320).optional(),
});
export type ZohoConfig = z.infer<typeof zohoConfigSchema>;

/** Access tokens last an hour and Zoho limits how many may be minted; keep one per integration. */
const tokens = new Map<string, { token: string; expiresAt: number }>();

export class ZohoDeskClient {
  private readonly hosts: ReturnType<typeof zohoHosts>;

  constructor(
    private readonly integrationId: string,
    private readonly config: ZohoConfig,
    private readonly credential: ZohoCredential,
    private readonly http: HttpOptions = {},
  ) {
    this.hosts = zohoHosts(config.dataCentre);
  }

  async accessToken(): Promise<string> {
    const cached = tokens.get(this.integrationId);
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
    const form = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: this.credential.clientId,
      client_secret: this.credential.clientSecret,
      refresh_token: this.credential.refreshToken,
    });
    const { status, body } = await requestJson<{
      access_token?: string;
      expires_in?: number;
      error?: string;
    }>(
      `https://${this.hosts.accounts}/oauth/v2/token`,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      },
      this.http,
      "Zoho Accounts",
    );
    if (status !== 200 || !body?.access_token) {
      throw new IntegrationError(
        "Zoho rejected the client credentials or refresh token. Check them and the data centre.",
        status,
      );
    }
    tokens.set(this.integrationId, {
      token: body.access_token,
      expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
    });
    return body.access_token;
  }

  private async call<T>(method: string, path: string, payload: unknown, write: boolean) {
    const token = await this.accessToken();
    const { status, body } = await requestJson<T & { message?: string; errorCode?: string }>(
      `https://${this.hosts.desk}/api/v1${path}`,
      {
        method,
        write,
        headers: {
          authorization: `Zoho-oauthtoken ${token}`,
          orgId: this.config.orgId,
          "content-type": "application/json",
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      },
      this.http,
      "Zoho Desk",
    );
    if (status === 401) tokens.delete(this.integrationId);
    if (status < 200 || status >= 300) {
      throw new IntegrationError(
        `Zoho Desk refused the request (HTTP ${status}${body?.errorCode ? `, ${body.errorCode}` : ""}).`,
        status,
      );
    }
    return body;
  }

  /** Comment on the ticket. Private by default: the agent sends the reply from Zoho (D-046). */
  async addComment(ticketId: string, text: string, isPublic: boolean) {
    const body = await this.call<{ id?: string }>(
      "POST",
      `/tickets/${encodeURIComponent(ticketId)}/comments`,
      { isPublic, content: escapeHtml(text).replace(/\n/g, "<br>") },
      true,
    );
    return { externalId: body?.id ? String(body.id) : null };
  }

  /** Email reply to the customer. The request format was not confirmed against Zoho's docs (D-046). */
  async sendReply(ticketId: string, input: { to: string; text: string }) {
    if (!this.config.fromAddress) {
      throw new IntegrationError("Set the support address replies are sent from.");
    }
    const body = await this.call<{ id?: string }>(
      "POST",
      `/tickets/${encodeURIComponent(ticketId)}/sendReply`,
      {
        channel: "EMAIL",
        to: input.to,
        fromEmailAddress: this.config.fromAddress,
        contentType: "html",
        content: escapeHtml(input.text).replace(/\n/g, "<br>"),
      },
      true,
    );
    return { externalId: body?.id ? String(body.id) : null };
  }
}
