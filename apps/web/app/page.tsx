import { Button } from "@zion/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { Bot, BookOpen, Network, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { getServiceHealth, SERVICES, type ServiceHealth } from "@/lib/services";

const CAPABILITIES = [
  {
    icon: Network,
    title: "MCP gateway",
    body: "Register MCP servers once, review their tools, and expose only what each project is authorised to use.",
  },
  {
    icon: BookOpen,
    title: "Persistent project knowledge",
    body: "Context belongs to the organisation — not to one conversation or AI vendor.",
  },
  {
    icon: Bot,
    title: "Multi-provider AI",
    body: "OpenAI and Anthropic behind one policy-enforced execution path.",
  },
  {
    icon: ShieldCheck,
    title: "Approvals and isolation",
    body: "Strict tenant, client and project isolation, with human approval for sensitive actions.",
  },
];

const TONE = { ok: "success", degraded: "warning", unreachable: "error" } as const;
const LABEL = { ok: "Operational", degraded: "Degraded", unreachable: "Unreachable" } as const;

function ServiceRow({ service }: { service: ServiceHealth }) {
  const checks = Object.entries(service.checks);
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div>
        <p className="text-sm font-medium">{service.name}</p>
        <p className="text-xs text-muted-foreground">
          {service.version ? `v${service.version}` : "No response"}
          {checks.length > 0 &&
            ` · ${checks.map(([name, status]) => `${name}: ${status.replace("_", " ")}`).join(", ")}`}
        </p>
      </div>
      <StatusBadge tone={TONE[service.state]}>{LABEL[service.state]}</StatusBadge>
    </li>
  );
}

async function ServiceStatusList() {
  const services = await getServiceHealth();
  return (
    <ul className="divide-y divide-border">
      {services.map((service) => (
        <ServiceRow key={service.id} service={service} />
      ))}
    </ul>
  );
}

function ServiceStatusSkeleton() {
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

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-12 px-6 py-16">
      <header className="flex flex-col gap-4">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-primary">
          AI infrastructure for every project
        </p>
        <h1 className="text-5xl font-semibold tracking-tight">Zion</h1>
        <p className="max-w-2xl text-lg text-muted-foreground">
          A centralised platform to manage clients, projects, MCP servers, AI providers, persistent
          project knowledge, support investigations and intelligent automation — securely, per
          tenant.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button asChild>
            <Link href="/workspaces">Open your workspaces</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/register">Create an account</Link>
          </Button>
        </div>
      </header>

      <section aria-labelledby="capabilities" className="flex flex-col gap-4">
        <h2 id="capabilities" className="sr-only">
          Capabilities
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {CAPABILITIES.map(({ icon: Icon, title, body }) => (
            <Card key={title}>
              <CardHeader>
                <Icon aria-hidden className="size-5 text-primary" />
                <CardTitle>{title}</CardTitle>
                <CardDescription>{body}</CardDescription>
              </CardHeader>
            </Card>
          ))}
        </div>
      </section>

      <section aria-labelledby="status">
        <Card>
          <CardHeader>
            <CardTitle id="status">Platform status</CardTitle>
            <CardDescription>
              Live readiness of the backend services in this environment.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Suspense fallback={<ServiceStatusSkeleton />}>
              <ServiceStatusList />
            </Suspense>
          </CardContent>
        </Card>
      </section>
    </main>
  );
}
