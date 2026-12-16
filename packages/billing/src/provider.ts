/**
 * Payment provider boundary (blueprint §66, ZION-101, D-060). Payment processing stays behind this
 * interface; entitlements never depend on which provider is used.
 */
export type ProviderKind = "simulated" | "paystack";

export interface CheckoutInput {
  /** Our checkout id: also the payment reference. */
  reference: string;
  organisationId: string;
  planKey: string;
  amountCents: number;
  currency: string;
  email: string;
  /** Where the provider returns the payer. */
  callbackUrl: string;
}

export interface CheckoutResult {
  url: string;
  externalCustomerId?: string;
}

/** Provider subscription states, normalised. */
export type ExternalStatus = "active" | "non_renewing" | "past_due" | "canceled";

export interface SubscriptionResult {
  subscriptionId: string;
  status: ExternalStatus;
  planCode?: string;
  customerId?: string;
  periodEnd?: Date;
  token?: string;
}

export type BillingEventType =
  | "checkout.completed"
  | "subscription.updated"
  | "payment.succeeded"
  | "payment.failed"
  | "subscription.canceled"
  | "ignored";

export interface BillingEvent {
  provider: ProviderKind;
  /** Deduplication key: the provider's event id, else the SHA-256 of the signed body. */
  id: string;
  type: BillingEventType;
  /** The provider's own event name, for the history. */
  rawType: string;
  occurredAt: Date;
  /** Our checkout id, when the payment started from a checkout. */
  reference?: string;
  customerId?: string;
  subscriptionId?: string;
  planCode?: string;
  status?: ExternalStatus;
  periodEnd?: Date;
  token?: string;
}

export interface BillingProvider {
  readonly kind: ProviderKind;
  createCheckout(input: CheckoutInput): Promise<CheckoutResult>;
  /** Authoritative state; null when the provider keeps none we can fetch. */
  getSubscription(externalId: string): Promise<SubscriptionResult | null>;
  cancelSubscription(externalId: string, token?: string | null): Promise<void>;
  /** Verifies the signature over the exact bytes received, then normalises the event. */
  verifyWebhook(
    payload: Buffer,
    headers: Record<string, string | undefined>,
  ): Promise<BillingEvent>;
  /** Plan key for a provider plan code. */
  planKeyFor(code: string | undefined): string | null;
}

export class BillingError extends Error {
  override name = "BillingError";
  constructor(
    message: string,
    readonly kind: "signature" | "provider" | "configuration" | "invalid" = "provider",
  ) {
    super(message);
  }
}

const toDate = (value: unknown): Date | undefined => {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
};
export { toDate };
