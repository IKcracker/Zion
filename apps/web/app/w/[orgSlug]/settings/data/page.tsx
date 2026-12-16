import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input } from "@zion/ui/components/form";
import { Alert } from "@zion/ui/components/states";
import type { Metadata } from "next";
import { Suspense } from "react";
import {
  cancelOrganisationDeletion,
  requestOrganisationDeletion,
  requestOrganisationExport,
} from "@/app/commercial-actions";
import { ActionForm } from "@/components/action-form";
import { ExportList } from "@/components/exports";
import { ListSkeleton, PageHeader, PermissionDenied } from "@/components/page";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { formatDate } from "@/lib/format";
import type { DataExport, OrganisationPlan } from "@/lib/types";

export const metadata: Metadata = { title: "Data and privacy" };

type Props = PageProps<"/w/[orgSlug]/settings/data">;

export default function DataPage({ params }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Data and privacy"
        description="Export everything the organisation holds, or delete the organisation. Only owners can do either."
      />
      <Suspense fallback={<ListSkeleton rows={4} />}>
        <Data params={params} />
      </Suspense>
    </div>
  );
}

async function Data({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  if (org.role !== "owner") return <PermissionDenied what="export or delete organisation data" />;
  const [exports, plan] = await Promise.all([
    apiGet<DataExport[]>(`/data-exports${qs({ scope: "organisation", organisationId: org.id })}`),
    apiGet<OrganisationPlan>(`/organisations/${org.id}/plan`),
  ]);
  const building = exports.some((e) => e.status === "queued" || e.status === "running");

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Export organisation data</CardTitle>
          <CardDescription>
            A compressed JSON file of the organisation&apos;s records: clients, projects, tickets,
            knowledge, conversations, agents, workflows, reports and audit history. Credentials,
            token hashes and search indexes are left out. Each file is kept for 7 days.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <ExportList exports={exports} />
          {!building && (
            <ActionForm
              action={requestOrganisationExport.bind(null, org.id)}
              submitLabel="Request export"
              variant="outline"
            />
          )}
        </CardContent>
      </Card>

      <Card className="border-destructive/30">
        <CardHeader>
          <CardTitle>Delete organisation</CardTitle>
          <CardDescription>
            Deletion is scheduled 30 days ahead. Meanwhile the paid plan is cancelled, new work is
            paused and any owner can cancel the deletion. Afterwards every record is removed
            permanently; the audit history is kept for 90 more days, then removed too.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {plan.deletionScheduledFor ? (
            <>
              <Alert>
                Scheduled for deletion on {formatDate(plan.deletionScheduledFor)}. Export the data
                before then if you need it.
              </Alert>
              <ActionForm
                action={cancelOrganisationDeletion.bind(null, org.id)}
                submitLabel="Cancel deletion"
                variant="outline"
              />
            </>
          ) : (
            <ActionForm
              action={requestOrganisationDeletion.bind(null, org.id)}
              submitLabel="Schedule deletion"
              variant="destructive"
              confirm={`Schedule ${org.name} for deletion in 30 days?`}
            >
              <Field label={`Type the slug "${org.slug}" to confirm`} htmlFor="confirmSlug">
                <Input id="confirmSlug" name="confirmSlug" required autoComplete="off" />
              </Field>
            </ActionForm>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
