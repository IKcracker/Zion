import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import {
  BillingError,
  toDate,
  type BillingEvent,
  type BillingProvider,
  type CheckoutInput,
  type CheckoutResult,
  type ExternalStatus,
  type SubscriptionResult,
} from "./provider";

/**
 * Paystack adapter (D-060, proposed provider: accepts South African merchants and recurring plans).
 * Endpoints and fields follow Paystack's published OpenAPI description; the webhook signature
 * (HMAC-SHA512 of the raw body with the secret key, `x-paystack-signature`) could not be checked
 * against the live documentation and must be confirmed with a test-mode account before launch.
 * Webhooks carry no event id, so the SHA-256 of the signed body is the deduplication key.
 */
const API = "https://api.paystack.co";

export interface PaystackOptions {
  secretKey: string;
  /** Plan key → Paystack plan code (PLN_…), created in the Paystack dashboard. */
  planCodes: Record<string, string>;
  fetch?: typeof fetch;
  baseUrl?: string;
}

const STATUS: Record<string, ExternalStatus> = {
  active: "active",
  "non-renewing": "non_renewing",
  attention: "past_due",
  completed: "canceled",
  cancelled: "canceled",
};

type Json = Record<string, unknown>;
const obj = (value: unknown): Json =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
const str = (value: unknown) =>
  typeof value === "string" && value.length > 0 && value.length <= 200 ? value : undefined;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class PaystackProvider implements BillingProvider {
  readonly kind = "paystack" as const;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: PaystackOptions) {
    if (!options.secretKey.startsWith("sk_")) {
      throw new BillingError("PAYSTACK_SECRET_KEY must be a secret key (sk_…).", "configuration");
    }
    this.fetchImpl = options.fetch ?? fetch;
  }

  private async call(method: "GET" | "POST", path: string, body?: Json): Promise<Json> {
    const res = await this.fetchImpl(`${this.options.baseUrl ?? API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.options.secretKey}`,
        "content-type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const json = obj(await res.json().catch(() => ({})));
    if (!res.ok || json.status !== true) {
      // Provider messages can echo request data; keep only a short, generic reason.
      throw new BillingError(`Paystack request failed (${res.status}).`, "provider");
    }
    return obj(json.data);
  }

  planKeyFor(code: string | undefined) {
    if (!code) return null;
    return Object.entries(this.options.planCodes).find(([, c]) => c === code)?.[0] ?? null;
  }

  async createCheckout(input: CheckoutInput): Promise<CheckoutResult> {
    const plan = this.options.planCodes[input.planKey];
    if (!plan) {
      throw new BillingError(
        `No Paystack plan code is configured for "${input.planKey}".`,
        "configuration",
      );
    }
    // A customer code first, so subscription events can be matched even if they arrive before
    // the payment event.
    let externalCustomerId: string | undefined;
    try {
      externalCustomerId = str(
        (await this.call("POST", "/customer", { email: input.email })).customer_code,
      );
    } catch {
      externalCustomerId = undefined;
    }
    const data = await this.call("POST", "/transaction/initialize", {
      email: input.email,
      // Required by the API; the plan's own amount applies when `plan` is set.
      amount: input.amountCents,
      plan,
      reference: input.reference,
      callback_url: input.callbackUrl,
      metadata: { organisationId: input.organisationId, planKey: input.planKey },
    });
    const url = str(data.authorization_url);
    if (!url?.startsWith("https://")) throw new BillingError("Paystack returned no checkout URL.");
    return { url, externalCustomerId };
  }

  async getSubscription(externalId: string): Promise<SubscriptionResult | null> {
    const data = await this.call("GET", `/subscription/${encodeURIComponent(externalId)}`);
    const status = STATUS[String(data.status)];
    if (!status) return null;
    return {
      subscriptionId: str(data.subscription_code) ?? externalId,
      status,
      planCode: str(obj(data.plan).plan_code),
      customerId: str(obj(data.customer).customer_code),
      periodEnd: toDate(data.next_payment_date),
      token: str(data.email_token),
    };
  }

  async cancelSubscription(externalId: string, token?: string | null) {
    if (!token) throw new BillingError("The subscription token is missing.", "invalid");
    await this.call("POST", "/subscription/disable", { code: externalId, token });
  }

  async verifyWebhook(payload: Buffer, headers: Record<string, string | undefined>) {
    const signature = headers["x-paystack-signature"] ?? "";
    if (!/^[0-9a-f]{128}$/.test(signature)) {
      throw new BillingError("Missing or malformed signature.", "signature");
    }
    const expected = createHmac("sha512", this.options.secretKey).update(payload).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) {
      throw new BillingError("The signature does not match.", "signature");
    }
    let body: Json;
    try {
      body = obj(JSON.parse(payload.toString("utf8")));
    } catch {
      throw new BillingError("The event body is not valid JSON.", "invalid");
    }
    return normalisePaystackEvent(body, createHash("sha256").update(payload).digest("hex"));
  }
}

/** Paystack event → normalised event. Unknown events are recorded as ignored. */
export function normalisePaystackEvent(body: Json, id: string): BillingEvent {
  const rawType = str(body.event) ?? "unknown";
  const data = obj(body.data);
  const customer = obj(data.customer);
  const plan = obj(data.plan);
  const subscription = obj(data.subscription);
  const base: BillingEvent = {
    provider: "paystack",
    id,
    type: "ignored",
    rawType,
    occurredAt:
      toDate(data.paid_at) ?? toDate(data.createdAt) ?? toDate(data.created_at) ?? new Date(),
    customerId: str(customer.customer_code),
    subscriptionId: str(data.subscription_code) ?? str(subscription.subscription_code),
    planCode: str(plan.plan_code),
  };
  switch (rawType) {
    case "charge.success": {
      const reference = str(data.reference);
      if (reference && UUID.test(reference)) {
        return { ...base, type: "checkout.completed", reference: reference.toLowerCase() };
      }
      return base.planCode ? { ...base, type: "payment.succeeded" } : base;
    }
    case "subscription.create":
    case "subscription.enable":
      return {
        ...base,
        type: "subscription.updated",
        status: STATUS[String(data.status)] ?? "active",
        periodEnd: toDate(data.next_payment_date),
        token: str(data.email_token),
      };
    case "subscription.not_renew":
      return { ...base, type: "subscription.updated", status: "non_renewing" };
    case "subscription.disable":
      return { ...base, type: "subscription.canceled", status: "canceled" };
    case "invoice.payment_failed":
      return { ...base, type: "payment.failed" };
    case "invoice.update":
      return data.paid === true || data.status === "success"
        ? { ...base, type: "payment.succeeded" }
        : base;
    default:
      return base;
  }
}
