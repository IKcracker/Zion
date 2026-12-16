import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Alert, Skeleton } from "@zion/ui/components/states";
import { idSchema } from "@zion/validators";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { completeSimulatedCheckout } from "@/app/commercial-actions";
import { ActionForm } from "@/components/action-form";
import { AppFrame } from "@/components/app-frame";

export const metadata: Metadata = { title: "Simulated checkout" };

/**
 * Development stand-in for a provider's hosted checkout (D-060). Paying sends a signed
 * checkout.completed event through the same verification and processing as a real webhook; the
 * API refuses it unless the simulated provider is configured and the caller owns the organisation.
 */
export default function SimulatedCheckoutPage({
  searchParams,
}: PageProps<"/billing/simulated-checkout">) {
  return (
    <AppFrame>
      <div className="mx-auto grid max-w-lg gap-4">
        <Suspense fallback={<Skeleton className="h-48" />}>
          <Checkout searchParams={searchParams} />
        </Suspense>
      </div>
    </AppFrame>
  );
}

async function Checkout({
  searchParams,
}: Pick<PageProps<"/billing/simulated-checkout">, "searchParams">) {
  const parsed = idSchema.safeParse((await searchParams).reference);
  if (!parsed.success) {
    return <Alert>This checkout link is incomplete. Start again from Billing.</Alert>;
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Simulated checkout</CardTitle>
        <CardDescription>
          Development only. No card is charged and no payment provider is contacted.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <p className="text-sm">
          Reference <span className="font-mono text-xs">{parsed.data}</span>
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <ActionForm
            action={completeSimulatedCheckout.bind(null, parsed.data)}
            submitLabel="Pay (simulated)"
            pendingLabel="Recording payment…"
            inline
          />
          <Link className="text-sm text-muted-foreground hover:underline" href="/workspaces">
            Cancel
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
