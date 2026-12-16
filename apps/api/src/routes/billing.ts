import {
  BillingError,
  cancelSubscription,
  PLAN_SQL,
  processBillingEvent,
  refreshSubscription,
  SimulatedBillingProvider,
  startCheckout,
  type BillingDeps,
  type BillingRuntime,
  type ProviderKind,
} from "@zion/billing";
import type { PrivilegedDatabase, Queryable } from "@zion/database";
import { forbidden, HttpError, notFound, ok } from "@zion/http";
import { checkoutSchema, idSchema } from "@zion/validators";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import { callerOf, found, requireMember } from "../lib/access";
import type { ApiDeps } from "../lib/context";
import { many, one } from "../lib/sql";

/** Billing (ZION-100 … ZION-102, D-059 … D-061). Owners pay; every member sees the plan. */
const orgParams = z.object({ id: idSchema });

const unavailable = (what: string) =>
  new HttpError(503, "SERVICE_UNAVAILABLE", `${what} is not configured on this server.`, {
    retryable: true,
  });

export const billingError = (error: unknown) => {
  if (!(error instanceof BillingError)) return error;
  if (error.kind === "configuration") return unavailable("Online payment");
  if (error.kind === "provider")
    return new HttpError(502, "SERVICE_UNAVAILABLE", "The payment provider did not respond.", {
      retryable: true,
    });
  return new HttpError(409, "CONFLICT", error.message);
};

async function requireOwner(tx: Queryable, organisationId: string) {
  const role = await requireMember(tx, organisationId);
  if (role !== "owner") throw forbidden("Only an owner can manage billing.");
  return role;
}

const flag = async (db: Queryable, key: string, org: string | null = null) =>
  (await db.query<{ on: boolean }>("select private.feature_enabled($1, $2) as on", [key, org]))
    .rows[0]?.on ?? false;

export async function billingRoutes(app: FastifyInstance, deps: ApiDeps) {
  const scoped = <T>(request: FastifyRequest, fn: (tx: Queryable) => Promise<T>) =>
    deps.db.asUser(callerOf(request), fn);
  const privileged = (): PrivilegedDatabase => {
    if (!deps.privileged) throw unavailable("The database");
    return deps.privileged;
  };
  const billingDeps = (): BillingDeps => ({
    privileged: privileged(),
    providers: deps.billing.providers,
  });

  app.get("/organisations/:id/plan", async (request) => {
    const { id } = orgParams.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const role = await requireMember(tx, id);
        const plan = await one<{ plan: Record<string, unknown> | null }>(
          tx,
          "select private.organisation_plan($1) as plan",
          [id],
        );
        const selfServe = await flag(tx, "billing.self_serve", id);
        return {
          ...found(plan?.plan ?? undefined, "Plan"),
          role,
          checkout: {
            available: selfServe && deps.billing.checkoutProvider !== null,
            provider: deps.billing.checkoutProvider,
          },
        };
      }),
    );
  });

  app.get("/organisations/:id/billing", async (request) => {
    const { id } = orgParams.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireOwner(tx, id);
        const subscription = await one(
          tx,
          `select plan_key, status, provider, trial_ends_at, current_period_end, grace_ends_at,
             cancel_at_period_end, custom_entitlements, updated_at
           from public.subscriptions where organisation_id = $1`,
          [id],
        );
        const checkouts = await many(
          tx,
          `select id, plan_key, provider, status, created_at, completed_at from public.billing_checkouts
           where organisation_id = $1 order by created_at desc limit 10`,
          [id],
        );
        const events = await many(
          tx,
          `select id, provider, event_type, occurred_at, received_at, outcome, detail from public.billing_events
           where organisation_id = $1 order by received_at desc limit 25`,
          [id],
        );
        return { subscription, checkouts, events };
      }),
    );
  });

  app.post("/organisations/:id/billing/checkout", async (request) => {
    const { id } = orgParams.parse(request.params);
    const input = checkoutSchema.parse(request.body);
    const caller = callerOf(request);
    const context = await scoped(request, async (tx) => {
      await requireOwner(tx, id);
      const org = found(
        await one<{ slug: string; deletionScheduledFor: string | null; email: string | null }>(
          tx,
          `select o.slug, o.deletion_scheduled_for, (select email from public.profiles where id = auth.uid()) as email
           from public.organisations o where o.id = $1`,
          [id],
        ),
        "Organisation",
      );
      if (org.deletionScheduledFor) {
        throw new HttpError(409, "CONFLICT", "The organisation is scheduled for deletion.");
      }
      if (!(await flag(tx, "billing.self_serve", id)) || !deps.billing.checkoutProvider) {
        throw new HttpError(
          409,
          "CONFLICT",
          "Online payment is not available yet. Contact us to arrange a plan.",
        );
      }
      return org;
    });
    const email = caller.email ?? context.email;
    if (!email) throw new HttpError(400, "BAD_REQUEST", "Your account has no email address.");
    try {
      const checkout = await startCheckout(billingDeps(), {
        provider: deps.billing.checkoutProvider!,
        organisationId: id,
        planKey: input.planKey,
        email,
        requestedBy: caller.userId,
        callbackUrl: `${deps.billing.appUrl}/w/${context.slug}/settings/billing`,
      });
      return ok(request, checkout);
    } catch (error) {
      throw billingError(error);
    }
  });

  app.post("/organisations/:id/billing/cancel", async (request) => {
    const { id } = orgParams.parse(request.params);
    await scoped(request, (tx) => requireOwner(tx, id));
    try {
      return ok(request, await cancelSubscription(billingDeps(), id));
    } catch (error) {
      throw billingError(error);
    }
  });

  app.post("/organisations/:id/billing/refresh", async (request) => {
    const { id } = orgParams.parse(request.params);
    await scoped(request, (tx) => requireOwner(tx, id));
    try {
      return ok(request, { result: await refreshSubscription(billingDeps(), id) });
    } catch (error) {
      throw billingError(error);
    }
  });

  // Development only: completes a simulated checkout by sending the provider's signed event
  // through the same verification and processing as a real webhook.
  app.post("/billing/simulated/complete", async (request) => {
    const { reference } = z.object({ reference: idSchema }).parse(request.body);
    const provider = deps.billing.providers.simulated;
    if (!(provider instanceof SimulatedBillingProvider)) throw notFound("Unknown checkout.");
    const checkout = found(
      (
        await privileged().query<{
          organisationId: string;
          planKey: string;
          customerId: string | null;
          status: string;
        }>(
          `select organisation_id as "organisationId", plan_key as "planKey",
             external_customer_id as "customerId", status
           from public.billing_checkouts where id = $1 and provider = 'simulated'`,
          [reference],
        )
      ).rows[0],
      "Checkout",
    );
    await scoped(request, (tx) => requireOwner(tx, checkout.organisationId));
    if (checkout.status !== "pending") {
      throw new HttpError(409, "CONFLICT", "This checkout is no longer open.");
    }
    const periodEnd = new Date();
    periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1);
    const signed = provider.sign({
      type: "checkout.completed",
      reference,
      customerId: checkout.customerId ?? undefined,
      subscriptionId: `sim_sub_${checkout.organisationId}`,
      planCode: checkout.planKey,
      periodEnd: periodEnd.toISOString(),
    });
    const event = await provider.verifyWebhook(Buffer.from(signed.body), signed.headers);
    return ok(request, await processBillingEvent(billingDeps(), event));
  });
}

/** Public: plans for the pricing page, and what sign-up and checkout allow. */
export async function publicRoutes(
  app: FastifyInstance,
  deps: { privileged: PrivilegedDatabase | null; billing: BillingRuntime },
) {
  const privileged = () => {
    if (!deps.privileged) throw unavailable("The database");
    return deps.privileged;
  };
  app.get("/plans", async (request) => ok(request, (await privileged().query(PLAN_SQL)).rows));
  app.get("/platform/status", async (request) => {
    const db = privileged();
    return ok(request, {
      signupInviteOnly: await flag(db, "signup.invite_only"),
      selfServeBilling:
        (await flag(db, "billing.self_serve")) && deps.billing.checkoutProvider !== null,
    });
  });
}

/** Provider webhooks: the signature is the credential (D-060). */
export async function billingWebhookRoutes(
  app: FastifyInstance,
  deps: { privileged: PrivilegedDatabase | null; billing: BillingRuntime },
) {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser(
    "*",
    { parseAs: "buffer", bodyLimit: 256 * 1024 },
    (_request, body, done) => done(null, body),
  );
  app.post("/billing/webhooks/:provider", async (request, reply) => {
    const { provider: kind } = z
      .object({ provider: z.enum(["simulated", "paystack"]) })
      .parse(request.params);
    const provider = deps.billing.providers[kind as ProviderKind];
    if (!provider) throw notFound("Unknown webhook.");
    if (!deps.privileged) throw unavailable("The database");
    const body = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const headers = Object.fromEntries(
      Object.entries(request.headers).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
    );
    let event;
    try {
      event = await provider.verifyWebhook(body, headers);
    } catch (error) {
      if (error instanceof BillingError && error.kind === "signature") {
        throw new HttpError(401, "UNAUTHENTICATED", "The webhook signature could not be verified.");
      }
      if (error instanceof BillingError) throw new HttpError(400, "BAD_REQUEST", error.message);
      throw error;
    }
    const billingDeps = { privileged: deps.privileged, providers: deps.billing.providers };
    const result = await processBillingEvent(billingDeps, event);
    if (result.outcome === "applied" && result.organisationId && event.subscriptionId) {
      // The provider's own state is authoritative; a failed fetch is retried by the billing tick.
      await refreshSubscription(billingDeps, result.organisationId).catch(() => null);
    }
    return reply.code(200).send(ok(request, { outcome: result.outcome }));
  });
}
