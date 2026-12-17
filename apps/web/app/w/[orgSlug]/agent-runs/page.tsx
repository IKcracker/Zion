import { Card, CardContent } from "@zion/ui/components/card";
import { Button } from "@zion/ui/components/button";
import { Field, Select } from "@zion/ui/components/form";
import type { Metadata } from "next";
import { Suspense } from "react";
import { AgentRunList } from "@/components/automation";
import { AutoRefresh } from "@/components/auto-refresh";
import { ListSkeleton, PageHeader } from "@/components/page";
import { ScopeNotice } from "@/components/scope-notice";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { ACTIVE_RUN, label } from "@/lib/format";
import { getScope } from "@/lib/scope";
import type { AgentRun } from "@/lib/types";

export const metadata: Metadata = { title: "Execution logs" };

type Props = PageProps<"/w/[orgSlug]/agent-runs">;

const STATUSES = [
  "queued",
  "running",
  "awaiting_approval",
  "completed",
  "failed",
  "timed_out",
  "cancelled",
];

export default function AgentRunsPage({ params, searchParams }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Execution logs"
        description="Every run, its trigger, the person it acted as and how it ended."
      />
      <Suspense fallback={<ListSkeleton />}>
        <Runs params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Runs({ params, searchParams }: Props) {
  const { orgSlug } = await params;
  const status = (await searchParams).status;
  const org = await getWorkspace(orgSlug);
  const filter = typeof status === "string" && STATUSES.includes(status) ? status : undefined;
  // The header's project (D-075) is applied by the API, so the latest 100 are that project's.
  const scope = await getScope(org.id);
  const runs = await apiGet<AgentRun[]>(
    `/agent-runs${qs({
      organisationId: org.id,
      limit: "100",
      projectId: scope.projectId ?? undefined,
      status: filter,
    })}`,
  );
  return (
    <div className="grid gap-4">
      <ScopeNotice scope={scope} organisationId={org.id} noun="runs" environments="ignored" />
      <AutoRefresh active={runs.some((r) => ACTIVE_RUN.includes(r.status))} intervalMs={4000} />
      <form className="flex items-end gap-2" action={`/w/${orgSlug}/agent-runs`}>
        <Field label="Status" htmlFor="status">
          <Select id="status" name="status" defaultValue={filter ?? ""} className="w-56">
            <option value="">All</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {label(s)}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" variant="outline">
          Filter
        </Button>
      </form>
      <Card>
        <CardContent className="p-0 pt-3">
          <AgentRunList
            runs={runs}
            orgSlug={orgSlug}
            empty={scope.project ? `No runs in ${scope.project.name}.` : undefined}
          />
        </CardContent>
      </Card>
    </div>
  );
}
