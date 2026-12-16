import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import {
  BillingError,
  type BillingEvent,
  type BillingProvider,
  type CheckoutInput,
  type CheckoutResult,
} from "./provider";

/**
 * Local and test payments (D-060). Checkout opens a page in Zion instead of a payment form; its
 * events are signed like a real provider's (HMAC-SHA256 over timestamp and body, five-minute
 * window) and go through the same webhook path. Never enabled in production.
 */
const SIGNATURE_HEADER = "x-zion-signature";
const TOLERANCE_SECONDS = 300;

const payloadSchema = z.object({
  id: z.string().min(1).max(200),
  type: z.enum([
    "checkout.completed",
    "subscription.updated",
    "payment.succeeded",
    "payment.failed",
    "subscription.canceled",
  ]),
  occurredAt: z.iso.datetime(),
  reference: z.uuid().optional(),
  customerId: z.string().max(200).optional(),
  subscriptionId: z.string().max(200).optional(),
  planCode: z.string().max(60).optional(),
  status: z.enum(["active", "non_renewing", "past_due", "canceled"]).optional(),
  periodEnd: z.iso.datetime().optional(),
});
export type SimulatedPayload = z.input<typeof payloadSchema>;

export class SimulatedBillingProvider implements BillingProvider {
  readonly kind = "simulated" as const;

  constructor(
    private readonly options: { secret: string; appUrl: string; now?: () => Date },
  ) {
    if (options.secret.length < 16) {
      throw new BillingError("The simulated billing secret is too short.", "configuration");
    }
  }

  private now() {
    return this.options.now?.() ?? new Date();
  }

  async createCheckout(input: CheckoutInput): Promise<CheckoutResult> {
    const url = new URL("/billing/simulated-checkout", this.options.appUrl);
    url.searchParams.set("reference", input.reference);
    return { url: url.toString(), externalCustomerId: `sim_cus_${input.organisationId}` };
  }

  async getSubscription() {
    return null;
  }

  async cancelSubscription() {}

  planKeyFor(code: string | undefined) {
    return code ?? null;
  }

  /** A signed webhook delivery, as the provider would send it. */
  sign(payload: Omit<SimulatedPayload, "id" | "occurredAt"> & { id?: string; occurredAt?: string }) {
    const body = JSON.stringify({
      id: payload.id ?? `sim_evt_${randomUUID()}`,
      occurredAt: payload.occurredAt ?? this.now().toISOString(),
      ...payload,
    });
    const t = Math.floor(this.now().getTime() / 1000);
    const v1 = createHmac("sha256", this.options.secret).update(`${t}.${body}`).digest("hex");
    return { body, headers: { [SIGNATURE_HEADER]: `t=${t},v1=${v1}` } };
  }

  async verifyWebhook(
    payload: Buffer,
    headers: Record<string, string | undefined>,
  ): Promise<BillingEvent> {
    const header = headers[SIGNATURE_HEADER] ?? "";
    const parts = Object.fromEntries(
      header.split(",").map((p) => p.split("=", 2) as [string, string]),
    );
    const t = Number(parts.t);
    if (!Number.isInteger(t) || !parts.v1 || !/^[0-9a-f]{64}$/.test(parts.v1)) {
      throw new BillingError("Missing or malformed signature.", "signature");
    }
    if (Math.abs(this.now().getTime() / 1000 - t) > TOLERANCE_SECONDS) {
      throw new BillingError("The signature has expired.", "signature");
    }
    const expected = createHmac("sha256", this.options.secret)
      .update(`${t}.`)
      .update(payload)
      .digest();
    if (!timingSafeEqual(expected, Buffer.from(parts.v1, "hex"))) {
      throw new BillingError("The signature does not match.", "signature");
    }
    let parsed;
    try {
      parsed = payloadSchema.parse(JSON.parse(payload.toString("utf8")));
    } catch {
      throw new BillingError("The event body is not valid.", "invalid");
    }
    return {
      provider: "simulated",
      id: parsed.id,
      type: parsed.type,
      rawType: parsed.type,
      occurredAt: new Date(parsed.occurredAt),
      reference: parsed.reference,
      customerId: parsed.customerId,
      subscriptionId: parsed.subscriptionId,
      planCode: parsed.planCode,
      status: parsed.status,
      periodEnd: parsed.periodEnd ? new Date(parsed.periodEnd) : undefined,
    };
  }
}
