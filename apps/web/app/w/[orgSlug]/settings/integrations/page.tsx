import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Checkbox, Field, Input, Select } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import { Suspense } from "react";
import {
  addIntegrationRoute,
  createIntegration,
  deleteIntegration,
  removeIntegrationRoute,
  rotateWebhookSecret,
  saveIntegrationCredential,
  setIntegrationStatus,
  testIntegration,
  updateIntegration,
} from "@/app/support-actions";
import { ActionForm } from "@/components/action-form";
import { Disclosure, ListSkeleton, PageHeader, PermissionDenied } from "@/components/page";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { publicApiUrl } from "@/lib/env";
import { formatDateTime, label } from "@/lib/format";
import type { Client, Integration, Member, Project } from "@/lib/types";

export const metadata: Metadata = { title: "Ticket integrations" };

type Props = PageProps<"/w/[orgSlug]/settings/integrations">;

const KIND_LABEL: Record<Integration["kind"], string> = {
  zoho_desk: "Zoho Desk",
  github: "GitHub issues",
  webhook: "Signed webhook",
};
const STATUS_TONE = { draft: "neutral", active: "success", disabled: "warning" } as const;
const ROUTE_FIELDS = [
  ["any", "Every ticket"],
  ["email_domain", "Reporter email domain"],
  ["department", "Department ID"],
  ["label", "Label"],
  ["project_code", "Project code"],
] as const;

export default function IntegrationsPage({ params }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Ticket integrations"
        description="Tickets arrive through signed webhooks and are routed to projects by your rules; anything unmatched waits for triage. Replies and pull requests go out only after approval."
      />
      <Suspense fallback={<ListSkeleton />}>
        <Integrations params={params} />
      </Suspense>
    </div>
  );
}

async function Integrations({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  if (org.role !== "owner" && org.role !== "admin")
    return <PermissionDenied what="manage ticket integrations" />;
  const [{ integrations }, projects, clients, members] = await Promise.all([
    apiGet<{ integrations: Integration[] }>(`/integrations${qs({ organisationId: org.id })}`),
    apiGet<Project[]>(`/projects${qs({ organisationId: org.id })}`),
    apiGet<Client[]>(`/clients${qs({ organisationId: org.id })}`),
    apiGet<Member[]>(`/organisations/${org.id}/members`),
  ]);
  const investigators = members.filter((m) => m.status === "active" && m.role !== "viewer");

  return (
    <div className="grid gap-6">
      <Disclosure summary="Add an integration">
        <ActionForm
          action={createIntegration.bind(null, org.id)}
          submitLabel="Create"
          valueLabel="Webhook secret — copy it now, it is not shown again"
        >
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Type" htmlFor="kind">
              <Select id="kind" name="kind" defaultValue="zoho_desk">
                {Object.entries(KIND_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Name" htmlFor="name">
              <Input id="name" name="name" required maxLength={120} />
            </Field>
            <Field
              label="Project"
              htmlFor="projectId"
              hint="Required for GitHub: the repository's project."
            >
              <Select id="projectId" name="projectId" defaultValue="">
                <option value="">—</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Only route to this client's projects" htmlFor="clientId">
              <Select id="clientId" name="clientId" defaultValue="">
                <option value="">Any client</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid gap-4 md:grid-cols-4">
            <Field label="GitHub owner" htmlFor="owner">
              <Input id="owner" name="owner" maxLength={39} placeholder="acme" />
            </Field>
            <Field label="GitHub repository" htmlFor="repo">
              <Input id="repo" name="repo" maxLength={100} placeholder="app" />
            </Field>
            <Field label="Zoho data centre" htmlFor="dataCentre">
              <Select id="dataCentre" name="dataCentre" defaultValue="us">
                {["us", "eu", "in", "au", "jp", "ca", "sa", "uk"].map((dc) => (
                  <option key={dc} value={dc}>
                    {dc.toUpperCase()}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Zoho organisation ID" htmlFor="orgId">
              <Input id="orgId" name="orgId" inputMode="numeric" />
            </Field>
          </div>
          <p className="text-xs text-muted-foreground">
            Credentials, routing and automatic investigation are set after creation. New
            integrations start as drafts and store nothing until activated.
          </p>
        </ActionForm>
      </Disclosure>

      {integrations.length === 0 ? (
        <EmptyState
          title="No integrations"
          description="Connect Zoho Desk, GitHub issues or any system that can send a signed webhook."
        />
      ) : (
        integrations.map((i) => (
          <IntegrationCard
            key={i.id}
            integration={i}
            projects={projects}
            investigators={investigators}
          />
        ))
      )}
    </div>
  );
}

function IntegrationCard({
  integration: i,
  projects,
  investigators,
}: {
  integration: Integration;
  projects: Project[];
  investigators: Member[];
}) {
  const url = `${publicApiUrl()}/api/v1/webhooks/${i.id}`;
  const current = i.routes.map((r) => ({
    matchField: r.matchField,
    matchValue: r.matchValue,
    projectId: r.projectId,
  }));
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="grid gap-1">
          <CardTitle>{i.name}</CardTitle>
          <CardDescription>
            {KIND_LABEL[i.kind]}
            {i.projectName && ` · ${i.projectName}`}
            {i.clientName && ` · only ${i.clientName}`} · last event{" "}
            {i.lastEventAt ? formatDateTime(i.lastEventAt) : "never"}
          </CardDescription>
        </div>
        <StatusBadge tone={STATUS_TONE[i.status]}>{label(i.status)}</StatusBadge>
      </CardHeader>
      <CardContent className="grid gap-5 text-sm">
        {i.lastError && <p className="text-destructive">{i.lastError}</p>}
        <div className="grid gap-1">
          <p className="font-medium">Webhook URL</p>
          <code className="rounded-md bg-muted/40 px-3 py-2 text-xs break-all">{url}</code>
          <p className="text-xs text-muted-foreground">
            {i.kind === "github" &&
              "Repository settings → Webhooks: content type application/json, this integration's secret, event “Issues”."}
            {i.kind === "zoho_desk" &&
              "Zoho Desk → Setup → Webhooks, event “Ticket Add”. Then enter the webhook ID below: every delivery is checked against Zoho's signing keys, organisation and webhook ID."}
            {i.kind === "webhook" &&
              "POST JSON {id, subject, description, priority, reporter: {name, email}, projectCode, labels} with headers X-Zion-Timestamp (Unix seconds), X-Zion-Signature: sha256=HMAC-SHA256(secret, “timestamp.body”) and optionally X-Zion-Delivery."}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {i.status !== "active" && (
            <ActionForm
              action={setIntegrationStatus.bind(null, i.id, "active")}
              submitLabel="Activate"
              inline
            />
          )}
          {i.status === "active" && (
            <ActionForm
              action={setIntegrationStatus.bind(null, i.id, "disabled")}
              submitLabel="Disable"
              variant="outline"
              inline
            />
          )}
          {i.kind !== "webhook" && (
            <ActionForm
              action={testIntegration.bind(null, i.id)}
              submitLabel="Test connection"
              variant="outline"
              inline
            />
          )}
          {i.kind !== "zoho_desk" && (
            <ActionForm
              action={rotateWebhookSecret.bind(null, i.id)}
              submitLabel={i.hasWebhookSecret ? "New webhook secret" : "Generate webhook secret"}
              variant="outline"
              valueLabel="Webhook secret — copy it now"
              confirm={
                i.hasWebhookSecret
                  ? "The current secret stops working immediately. Continue?"
                  : undefined
              }
            />
          )}
        </div>

        {i.kind !== "webhook" && (
          <Disclosure
            summary={
              i.hasCredential ? "Replace the credential (stored encrypted)" : "Add the credential"
            }
          >
            <ActionForm
              action={saveIntegrationCredential.bind(null, i.id, i.kind)}
              submitLabel="Store credential"
              resetOnSuccess
            >
              {i.kind === "github" ? (
                <Field
                  label="Fine-grained token"
                  htmlFor={`token-${i.id}`}
                  hint="Only this repository: Contents and Pull requests read/write, Issues read/write. Never a token with admin rights."
                >
                  <Input
                    id={`token-${i.id}`}
                    name="token"
                    type="password"
                    autoComplete="off"
                    required
                  />
                </Field>
              ) : (
                <div className="grid gap-4 md:grid-cols-3">
                  <Field label="Client ID" htmlFor={`cid-${i.id}`}>
                    <Input id={`cid-${i.id}`} name="clientId" autoComplete="off" required />
                  </Field>
                  <Field label="Client secret" htmlFor={`cs-${i.id}`}>
                    <Input
                      id={`cs-${i.id}`}
                      name="clientSecret"
                      type="password"
                      autoComplete="off"
                      required
                    />
                  </Field>
                  <Field
                    label="Refresh token"
                    htmlFor={`rt-${i.id}`}
                    hint="Scopes: Desk.tickets.READ, Desk.tickets.UPDATE"
                  >
                    <Input
                      id={`rt-${i.id}`}
                      name="refreshToken"
                      type="password"
                      autoComplete="off"
                      required
                    />
                  </Field>
                </div>
              )}
            </ActionForm>
          </Disclosure>
        )}

        <Disclosure summary="Settings and automatic work">
          <ActionForm
            action={updateIntegration.bind(null, i.id, i.kind)}
            submitLabel="Save settings"
          >
            <input type="hidden" name="autoInvestigateShown" value="1" />
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Name" htmlFor={`name-${i.id}`}>
                <Input id={`name-${i.id}`} name="name" defaultValue={i.name} maxLength={120} />
              </Field>
              {i.kind === "github" && (
                <>
                  <Field label="Owner" htmlFor={`owner-${i.id}`}>
                    <Input
                      id={`owner-${i.id}`}
                      name="owner"
                      defaultValue={i.config.owner}
                      maxLength={39}
                    />
                  </Field>
                  <Field label="Repository" htmlFor={`repo-${i.id}`}>
                    <Input
                      id={`repo-${i.id}`}
                      name="repo"
                      defaultValue={i.config.repo}
                      maxLength={100}
                    />
                  </Field>
                  <Field label="Only issues with label" htmlFor={`label-${i.id}`}>
                    <Input
                      id={`label-${i.id}`}
                      name="issueLabel"
                      defaultValue={i.config.issueLabel}
                      maxLength={100}
                    />
                  </Field>
                </>
              )}
              {i.kind === "zoho_desk" && (
                <>
                  <Field label="Data centre" htmlFor={`dc-${i.id}`}>
                    <Select
                      id={`dc-${i.id}`}
                      name="dataCentre"
                      defaultValue={i.config.dataCentre ?? "us"}
                    >
                      {["us", "eu", "in", "au", "jp", "ca", "sa", "uk"].map((dc) => (
                        <option key={dc} value={dc}>
                          {dc.toUpperCase()}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Organisation (portal) ID" htmlFor={`org-${i.id}`}>
                    <Input
                      id={`org-${i.id}`}
                      name="orgId"
                      defaultValue={i.config.orgId}
                      inputMode="numeric"
                    />
                  </Field>
                  <Field label="Webhook ID" htmlFor={`wh-${i.id}`}>
                    <Input
                      id={`wh-${i.id}`}
                      name="webhookId"
                      defaultValue={i.config.webhookId}
                      inputMode="numeric"
                    />
                  </Field>
                  <Field
                    label="Approved replies"
                    htmlFor={`del-${i.id}`}
                    hint="Private comments are the safe default."
                  >
                    <Select
                      id={`del-${i.id}`}
                      name="delivery"
                      defaultValue={i.config.delivery ?? "comment"}
                    >
                      <option value="comment">Private comment for an agent to send</option>
                      <option value="reply">Email reply to the customer</option>
                    </Select>
                  </Field>
                </>
              )}
              <Field
                label="Run automatic work as"
                htmlFor={`runas-${i.id}`}
                hint="Classification and investigations use this person's access."
              >
                <Select id={`runas-${i.id}`} name="runAs" defaultValue={i.runAs ?? ""}>
                  <option value="">Nobody (no automatic work)</option>
                  {investigators.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.fullName ?? m.email} ({label(m.role)})
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <label className="flex items-center gap-2">
              <Checkbox name="autoInvestigate" defaultChecked={i.autoInvestigate} /> Investigate
              routed tickets automatically
            </label>
          </ActionForm>
        </Disclosure>

        <div className="grid gap-2">
          <p className="font-medium">Routing</p>
          <p className="text-xs text-muted-foreground">
            The first matching rule wins; a project code sent by the source names its project
            directly
            {i.kind === "github" ? "; otherwise GitHub issues go to the repository's project" : ""}.
            Unmatched tickets wait for triage.
          </p>
          {i.routes.length > 0 && (
            <ol className="grid gap-1">
              {i.routes.map((r, n) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground">{n + 1}.</span>
                  <span>
                    {ROUTE_FIELDS.find(([f]) => f === r.matchField)?.[1]}
                    {r.matchValue && ` = ${r.matchValue}`} → {r.projectName}
                  </span>
                  <ActionForm
                    action={removeIntegrationRoute.bind(null, i.id, current, n)}
                    submitLabel="Remove"
                    variant="ghost"
                    size="sm"
                    quiet
                    inline
                  />
                </li>
              ))}
            </ol>
          )}
          <ActionForm
            action={addIntegrationRoute.bind(null, i.id, current)}
            submitLabel="Add rule"
            variant="outline"
            inline
          >
            <Select
              name="matchField"
              aria-label="Match"
              defaultValue="email_domain"
              className="w-52"
            >
              {ROUTE_FIELDS.map(([f, l]) => (
                <option key={f} value={f}>
                  {l}
                </option>
              ))}
            </Select>
            <Input
              name="matchValue"
              aria-label="Value"
              placeholder="client.com"
              className="w-44"
              maxLength={200}
            />
            <Select name="projectId" aria-label="Project" className="w-56">
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} · {p.name}
                </option>
              ))}
            </Select>
          </ActionForm>
        </div>

        <div>
          <ActionForm
            action={deleteIntegration.bind(null, i.id)}
            submitLabel="Delete integration"
            variant="destructive"
            confirm={`Delete “${i.name}”? Its credential, secret, rules and delivery log are removed; tickets stay.`}
            inline
          />
        </div>
      </CardContent>
    </Card>
  );
}
