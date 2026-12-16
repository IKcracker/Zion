import { isAdminRole } from "@zion/auth/permissions";
import { Card, CardContent, CardHeader, CardTitle } from "@zion/ui/components/card";
import { Field, Input } from "@zion/ui/components/form";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { updateOrganisation } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { ListSkeleton, PageHeader, PermissionDenied } from "@/components/page";
import { getWorkspace } from "@/lib/data";
import { formatDate, label } from "@/lib/format";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage({ params }: PageProps<"/w/[orgSlug]/settings">) {
  return (
    <>
      <PageHeader
        title="Organisation settings"
        actions={
          <nav aria-label="Settings" className="flex flex-wrap gap-4 text-sm">
            <Link className="text-primary hover:underline" href="settings/billing">
              Plan and billing
            </Link>
            <Link className="text-primary hover:underline" href="settings/data">
              Data and privacy
            </Link>
            <Link className="text-primary hover:underline" href="settings/integrations">
              Ticket integrations
            </Link>
          </nav>
        }
      />
      <Suspense fallback={<ListSkeleton rows={5} />}>
        <Settings params={params} />
      </Suspense>
    </>
  );
}

async function Settings({ params }: Pick<PageProps<"/w/[orgSlug]/settings">, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  if (!isAdminRole(org.role)) return <PermissionDenied what="change organisation settings" />;
  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
        </CardHeader>
        <CardContent>
          <ActionForm action={updateOrganisation.bind(null, org.id)} submitLabel="Save settings">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" htmlFor="name">
                <Input
                  id="name"
                  name="name"
                  defaultValue={org.name}
                  required
                  minLength={2}
                  maxLength={100}
                />
              </Field>
              <Field label="Industry" htmlFor="industry">
                <Input
                  id="industry"
                  name="industry"
                  defaultValue={org.industry ?? ""}
                  maxLength={100}
                />
              </Field>
              <Field label="Company size" htmlFor="companySize">
                <Input
                  id="companySize"
                  name="companySize"
                  defaultValue={org.companySize ?? ""}
                  placeholder="e.g. 11–50"
                  maxLength={50}
                />
              </Field>
              <Field label="Country" htmlFor="country">
                <Input
                  id="country"
                  name="country"
                  defaultValue={org.country ?? ""}
                  maxLength={100}
                />
              </Field>
              <Field
                label="Time zone"
                htmlFor="timezone"
                hint="IANA name, e.g. Africa/Johannesburg."
              >
                <Input
                  id="timezone"
                  name="timezone"
                  defaultValue={org.timezone}
                  required
                  maxLength={64}
                />
              </Field>
              <Field label="Currency" htmlFor="currency" hint="ISO 4217 code.">
                <Input
                  id="currency"
                  name="currency"
                  defaultValue={org.currency}
                  required
                  pattern="[A-Za-z]{3}"
                  className="uppercase"
                />
              </Field>
              <Field
                label="Data retention (days)"
                htmlFor="retentionDays"
                hint={
                  org.role === "owner"
                    ? "30–3650 days."
                    : "30–3650 days. Only an owner can change data retention."
                }
              >
                <Input
                  id="retentionDays"
                  name="retentionDays"
                  type="number"
                  min={30}
                  max={3650}
                  defaultValue={org.retentionDays}
                  readOnly={org.role !== "owner"}
                  required
                />
              </Field>
            </div>
          </ActionForm>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Workspace</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-2 text-sm sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted-foreground">Slug</dt>
            <dd className="font-mono">{org.slug}</dd>
            <dt className="text-muted-foreground">Plan</dt>
            <dd>
              <Link className="text-primary hover:underline" href="settings/billing">
                {label(org.plan)}
              </Link>
            </dd>
            <dt className="text-muted-foreground">Status</dt>
            <dd>{label(org.status)}</dd>
            <dt className="text-muted-foreground">Created</dt>
            <dd>{formatDate(org.createdAt)}</dd>
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
