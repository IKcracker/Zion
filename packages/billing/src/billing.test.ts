import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { PaystackProvider } from "./paystack";
import { SimulatedBillingProvider } from "./simulated";
import { transition, type SubscriptionState } from "./state";

const NOW = new Date("2027-01-10T12:00:00Z");
const base: SubscriptionState = {
  planKey: "professional",
  status: "trialing",
  provider: "none",
  externalCustomerId: null,
  externalSubscriptionId: null,
  externalToken: null,
  currentPeriodEnd: null,
  graceEndsAt: null,
  cancelAtPeriodEnd: false,
  providerUpdatedAt: null,
};
const event = (type: string, extra: object = {}) => ({
  provider: "simulated" as const,
  id: `e-${type}`,
  type: type as never,
  rawType: type,
  occurredAt: NOW,
  ...extra,
});

describe("subscription transitions", () => {
  it("activates only the plan recorded on the checkout", () => {
    const step = transition(base, event("checkout.completed", { planCode: "enterprise" }), {
      checkoutPlan: "starter",
      now: NOW,
    });
    expect(step.outcome).toBe("applied");
    if (step.outcome === "applied") {
      expect(step.next.planKey).toBe("starter");
      expect(step.next.status).toBe("active");
    }
    expect(transition(base, event("checkout.completed"), { now: NOW }).outcome).toBe("ignored");
  });

  it("gives grace on failed payment, keeps paid time on cancel and drops stale events", () => {
    const active = {
      ...base,
      status: "active" as const,
      provider: "simulated",
      currentPeriodEnd: new Date("2027-02-01T00:00:00Z"),
      providerUpdatedAt: NOW,
    };
    const failed = transition(active, event("payment.failed"), { now: NOW });
    expect(failed.outcome === "applied" && failed.next.status).toBe("past_due");
    expect(failed.outcome === "applied" && failed.next.graceEndsAt?.toISOString()).toBe(
      "2027-01-17T12:00:00.000Z",
    );
    const cancelled = transition(active, event("subscription.canceled"), { now: NOW });
    expect(cancelled.outcome === "applied" && cancelled.next).toMatchObject({
      status: "active",
      cancelAtPeriodEnd: true,
    });
    const old = transition(
      active,
      event("payment.failed", { occurredAt: new Date("2027-01-01T00:00:00Z") }),
      { now: NOW },
    );
    expect(old.outcome).toBe("stale");
  });
});

describe("webhook signatures", () => {
  it("simulated: accepts its own signature, rejects tampering and old deliveries", async () => {
    let clock = NOW;
    const provider = new SimulatedBillingProvider({
      secret: "0123456789abcdef0123",
      appUrl: "http://localhost:3000",
      now: () => clock,
    });
    const signed = provider.sign({ type: "payment.failed", customerId: "c1" });
    const parsed = await provider.verifyWebhook(Buffer.from(signed.body), signed.headers);
    expect(parsed).toMatchObject({ type: "payment.failed", customerId: "c1" });
    await expect(
      provider.verifyWebhook(Buffer.from(signed.body.replace("c1", "c2")), signed.headers),
    ).rejects.toThrow(/does not match/);
    clock = new Date(NOW.getTime() + 10 * 60_000);
    await expect(provider.verifyWebhook(Buffer.from(signed.body), signed.headers)).rejects.toThrow(
      /expired/,
    );
  });

  it("paystack: HMAC-SHA512 of the body; checkout references and subscription events", async () => {
    const provider = new PaystackProvider({
      secretKey: "sk_test_abc",
      planCodes: { starter: "PLN_a1" },
    });
    const body = JSON.stringify({
      event: "subscription.create",
      data: {
        subscription_code: "SUB_1",
        status: "active",
        email_token: "tok",
        next_payment_date: "2027-02-10T00:00:00.000Z",
        plan: { plan_code: "PLN_a1" },
        customer: { customer_code: "CUS_1" },
      },
    });
    const sig = createHmac("sha512", "sk_test_abc").update(body).digest("hex");
    const parsed = await provider.verifyWebhook(Buffer.from(body), {
      "x-paystack-signature": sig,
    });
    expect(parsed).toMatchObject({
      type: "subscription.updated",
      subscriptionId: "SUB_1",
      customerId: "CUS_1",
      status: "active",
      token: "tok",
    });
    expect(provider.planKeyFor(parsed.planCode)).toBe("starter");
    await expect(
      provider.verifyWebhook(Buffer.from(body), { "x-paystack-signature": "0".repeat(128) }),
    ).rejects.toThrow(/does not match/);
  });
});
