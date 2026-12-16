import { randomBytes } from "node:crypto";
import { z } from "zod";

import { PaystackProvider } from "./paystack";
import { BillingError, type BillingProvider, type ProviderKind } from "./provider";
import { SimulatedBillingProvider } from "./simulated";

const blank = (v: unknown) => (v === "" ? undefined : v);

/** Billing settings shared by the API and the worker (server-only). */
export const billingEnvShape = {
  /** Which provider runs checkout. Default: simulated outside production, none in production. */
  BILLING_PROVIDER: z.preprocess(blank, z.enum(["none", "simulated", "paystack"]).optional()),
  /** HMAC key for simulated webhooks; a random per-process key when unset (development only). */
  ZION_SIMULATED_BILLING_SECRET: z.preprocess(blank, z.string().min(16).optional()),
  PAYSTACK_SECRET_KEY: z.preprocess(blank, z.string().startsWith("sk_").optional()),
  /** `starter:PLN_…,professional:PLN_…,business:PLN_…` */
  PAYSTACK_PLAN_CODES: z.preprocess(
    blank,
    z
      .string()
      .regex(/^([a-z_]+:PLN_[A-Za-z0-9]+)(,[a-z_]+:PLN_[A-Za-z0-9]+)*$/)
      .optional(),
  ),
  /** Public web URL: checkout returns here. */
  NEXT_PUBLIC_SITE_URL: z.preprocess(blank, z.url().default("http://localhost:3000")),
};

export interface BillingRuntime {
  providers: Partial<Record<ProviderKind, BillingProvider>>;
  /** Provider used for new checkouts; null when online payment is off. */
  checkoutProvider: ProviderKind | null;
  appUrl: string;
}

export function billingRuntime(env: {
  NODE_ENV: string;
  BILLING_PROVIDER?: "none" | "simulated" | "paystack";
  ZION_SIMULATED_BILLING_SECRET?: string;
  PAYSTACK_SECRET_KEY?: string;
  PAYSTACK_PLAN_CODES?: string;
  NEXT_PUBLIC_SITE_URL: string;
}): BillingRuntime {
  const production = env.NODE_ENV === "production";
  const choice = env.BILLING_PROVIDER ?? (production ? "none" : "simulated");
  const providers: BillingRuntime["providers"] = {};
  if (choice === "simulated") {
    if (production) {
      throw new BillingError("Simulated billing cannot run in production.", "configuration");
    }
    providers.simulated = new SimulatedBillingProvider({
      secret: env.ZION_SIMULATED_BILLING_SECRET ?? randomBytes(32).toString("hex"),
      appUrl: env.NEXT_PUBLIC_SITE_URL,
    });
  }
  if (env.PAYSTACK_SECRET_KEY) {
    providers.paystack = new PaystackProvider({
      secretKey: env.PAYSTACK_SECRET_KEY,
      planCodes: Object.fromEntries(
        (env.PAYSTACK_PLAN_CODES ?? "")
          .split(",")
          .filter(Boolean)
          .map((pair) => pair.split(":") as [string, string]),
      ),
    });
  }
  if (choice === "paystack" && !providers.paystack) {
    throw new BillingError("BILLING_PROVIDER=paystack needs PAYSTACK_SECRET_KEY.", "configuration");
  }
  return {
    providers,
    checkoutProvider: choice === "none" ? null : choice,
    appUrl: env.NEXT_PUBLIC_SITE_URL,
  };
}
