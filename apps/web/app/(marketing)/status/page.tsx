import { Card, CardContent, CardDescription, CardHeader } from "@zion/ui/components/card";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import { Suspense } from "react";
import { getServiceHealth, SERVICES } from "@/lib/services";

export const metadata: Metadata = { title: "Status" };

const TONE = { ok: "success", degraded: "warning", unreachable: "error" } as const;
const LABEL = { ok: "Operational", degraded: "Degraded", unreachable: "Unavailable" } as const;

/** Public service status. States only: versions and dependency details stay internal. */
export default function StatusPage() {
  return (
    <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-6 py-16">
      <Card>
        <CardHeader>
          <h1 className="text-base font-semibold">Platform status</h1>
          <CardDescription>
            Live readiness of Zion&apos;s services, checked on each visit.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<StatusSkeleton />}>
            <StatusList />
          </Suspense>
        </CardContent>
      </Card>
    </main>
  );
}

async function StatusList() {
  const services = await getServiceHealth();
  return (
    <ul className="divide-y divide-border">
      {services.map((service) => (
        <li key={service.id} className="flex items-center justify-between gap-3 py-3">
          <p className="text-sm font-medium">{service.name}</p>
          <StatusBadge tone={TONE[service.state]}>{LABEL[service.state]}</StatusBadge>
        </li>
      ))}
    </ul>
  );
}

function StatusSkeleton() {
  return (
    <ul className="divide-y divide-border" aria-busy="true" aria-label="Loading service status">
      {SERVICES.map((service) => (
        <li key={service.id} className="flex items-center justify-between py-3">
          <p className="text-sm font-medium">{service.name}</p>
          <span className="h-5 w-24 animate-pulse rounded-full bg-muted" />
        </li>
      ))}
    </ul>
  );
}
