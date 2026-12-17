import { StatusBadge } from "@zion/ui/components/status-badge";
import {
  ArrowUpRight,
  CircleCheck,
  CircleHelp,
  FlaskConical,
  GitPullRequest,
  LoaderCircle,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { investigateTicket, retryInvestigation } from "@/app/support-actions";
import { ActionForm } from "@/components/action-form";
import { PanelLabel } from "@/components/side-panel";
import {
  formatRelative,
  formatTokens,
  formatUsd,
  INVESTIGATION_TONE,
  label,
  PROPOSAL_TONE,
  RISK_TONE,
} from "@/lib/format";
import type { Investigation, InvestigationDetail } from "@/lib/types";

/** The structured part of a completed investigation (validated by the worker before it is stored). */
export interface InvestigationResult {
  possibleRootCauses?: string[];
  affectedComponents?: string[];
  recommendedActions?: {
    title: string;
    description: string;
    riskLevel: string;
    approvalRequired: boolean;
  }[];
  missingInformation?: string[];
  conflicts?: { description: string; evidenceIds: string[] }[];
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5 border-t border-border pt-3">
      <PanelLabel>{title}</PanelLabel>
      {children}
    </div>
  );
}

/**
 * The Support Desk's AI investigation panel. Verified findings (each cites evidence) and suspected
 * causes (hypotheses) are listed apart, so a guess is never read as a fact.
 */
export function TicketInvestigationPanel({
  orgSlug,
  ticketId,
  latest,
  detail,
  canInvestigate,
  affectedSystems,
}: {
  orgSlug: string;
  ticketId: string;
  latest: Investigation | undefined;
  detail: InvestigationDetail | null;
  canInvestigate: boolean;
  affectedSystems: string[];
}) {
  const running = latest && (latest.status === "queued" || latest.status === "running");
  const ended = latest?.status === "failed" || latest?.status === "cancelled";
  const startButton = canInvestigate && !running && !ended && (
    <ActionForm
      action={investigateTicket.bind(null, ticketId)}
      submitLabel={latest ? "Investigate again" : "Investigate"}
      pendingLabel="Starting…"
      variant={latest ? "outline" : "default"}
      size="sm"
      inline
    />
  );

  if (!latest) {
    return (
      <div className="grid gap-3 text-[13px]">
        <p className="text-muted-foreground">
          No investigation yet. Zion reads the project&apos;s knowledge, repository and
          policy-allowed tools, then reports what it could verify and what it only suspects.
        </p>
        {startButton}
      </div>
    );
  }

  const inv = detail?.investigation;
  const result = (inv?.result ?? {}) as InvestigationResult;
  const verified = detail?.findings.filter((f) => f.status === "confirmed") ?? [];
  const suspected = detail?.findings.filter((f) => f.status !== "confirmed") ?? [];
  const affected = [...new Set([...(result.affectedComponents ?? []), ...affectedSystems])];
  const evidenceHref = (labelId: string) =>
    inv ? `/w/${orgSlug}/investigations/${inv.id}#${labelId}` : "#";

  return (
    <div className="grid gap-3 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={INVESTIGATION_TONE[latest.status]}>{label(latest.status)}</StatusBadge>
        <span className="text-xs text-muted-foreground" suppressHydrationWarning>
          {latest.triggerType === "automatic" ? "Automatic" : (latest.requestedByName ?? "—")} ·{" "}
          {formatRelative(latest.createdAt)}
        </span>
      </div>

      {running && (
        <p className="flex items-center gap-2 text-muted-foreground" role="status">
          <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
          Gathering evidence and asking the model…
        </p>
      )}
      {latest.status === "failed" && (
        <p className="text-destructive">{latest.errorMessage ?? "The investigation failed."}</p>
      )}
      {(latest.status === "failed" || latest.status === "cancelled") && canInvestigate && (
        <ActionForm
          action={retryInvestigation.bind(null, latest.id)}
          submitLabel="Run again"
          variant="outline"
          size="sm"
          inline
        />
      )}

      {inv && (
        <>
          {inv.id !== latest.id && (
            <p className="text-xs text-muted-foreground">
              Showing the last completed investigation.
            </p>
          )}
          {inv.summary && <p className="leading-relaxed">{inv.summary}</p>}

          <Block title={`Verified · ${verified.length}`}>
            {verified.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nothing confirmed by evidence yet.</p>
            ) : (
              <ul className="grid gap-2">
                {verified.map((f) => (
                  <li key={f.ordinal} className="flex gap-2">
                    <CircleCheck aria-hidden className="mt-0.5 size-3.5 shrink-0 text-success" />
                    <span className="min-w-0">
                      <span className="sr-only">Verified: </span>
                      {f.description}{" "}
                      {f.evidenceLabels.map((l) => (
                        <Link
                          key={l}
                          href={evidenceHref(l)}
                          className="font-mono text-[11px] text-primary hover:underline"
                        >
                          [{l}]
                        </Link>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Block>

          {(suspected.length > 0 || !!result.possibleRootCauses?.length) && (
            <Block title="Suspected · not yet proven">
              <ul className="grid gap-2">
                {suspected.map((f) => (
                  <li key={f.ordinal} className="flex gap-2">
                    <CircleHelp aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warning" />
                    <span className="min-w-0">
                      <span className="sr-only">Suspected: </span>
                      {f.description}
                    </span>
                  </li>
                ))}
                {result.possibleRootCauses?.map((cause) => (
                  <li key={cause} className="flex gap-2">
                    <CircleHelp aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warning" />
                    <span className="min-w-0">
                      <span className="sr-only">Possible root cause: </span>
                      {cause}
                    </span>
                  </li>
                ))}
              </ul>
            </Block>
          )}

          {affected.length > 0 && (
            <Block title="Affected systems">
              <ul className="flex flex-wrap gap-1">
                {affected.map((s) => (
                  <li
                    key={s}
                    className="rounded-md border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px]"
                  >
                    {s}
                  </li>
                ))}
              </ul>
            </Block>
          )}

          {!!result.recommendedActions?.length && (
            <Block title="Suggested resolution">
              <ol className="grid gap-2">
                {result.recommendedActions.map((a, n) => (
                  <li key={a.title} className="grid gap-0.5">
                    <span className="font-medium">
                      {n + 1}. {a.title}
                    </span>
                    <span className="text-muted-foreground">{a.description}</span>
                    <span className="flex flex-wrap gap-1.5 pt-0.5">
                      <StatusBadge tone={RISK_TONE[a.riskLevel] ?? "neutral"}>
                        {label(a.riskLevel)} risk
                      </StatusBadge>
                      {a.approvalRequired && (
                        <StatusBadge tone="warning">Needs approval</StatusBadge>
                      )}
                    </span>
                  </li>
                ))}
              </ol>
            </Block>
          )}

          {detail.proposals.length > 0 && (
            <Block title="Proposed code changes">
              <ul className="grid gap-1.5">
                {detail.proposals.map((p) => (
                  <li key={p.id} className="flex items-center gap-2">
                    <GitPullRequest
                      aria-hidden
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                    <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
                      {p.filePath ?? "(no file path)"}
                    </span>
                    <StatusBadge tone={PROPOSAL_TONE[p.status]}>{label(p.status)}</StatusBadge>
                  </li>
                ))}
              </ul>
              <Link
                href={`/w/${orgSlug}/investigations/${inv.id}`}
                className="text-xs font-medium text-primary hover:underline"
              >
                Review the changes
              </Link>
            </Block>
          )}

          {detail.tests.length > 0 && (
            <Block title="Recommended tests">
              <ul className="grid gap-1.5">
                {detail.tests.map((t) => (
                  <li key={t.ordinal} className="flex gap-2">
                    <FlaskConical
                      aria-hidden
                      className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                    />
                    <span className="min-w-0">{t.description}</span>
                  </li>
                ))}
              </ul>
            </Block>
          )}

          {!!result.conflicts?.length && (
            <Block title="Conflicting evidence">
              <ul className="grid gap-1.5">
                {result.conflicts.map((c) => (
                  <li key={c.description} className="flex gap-2">
                    <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warning" />
                    <span className="min-w-0">
                      {c.description}{" "}
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {c.evidenceIds.join(", ")}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </Block>
          )}

          {!!result.missingInformation?.length && (
            <Block title="Missing information">
              <ul className="list-disc pl-4 text-muted-foreground">
                {result.missingInformation.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </Block>
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border pt-3 text-xs text-muted-foreground">
            <span className="min-w-0 flex-1">
              {inv.modelName ?? "Model"} · {formatTokens(inv.inputTokens + inv.outputTokens)} tokens
              · {formatUsd(inv.costUsd)}
            </span>
            <Link
              href={`/w/${orgSlug}/investigations/${inv.id}`}
              className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline"
            >
              Evidence
              <ArrowUpRight aria-hidden className="size-3" />
            </Link>
          </div>
        </>
      )}
      {startButton && <div>{startButton}</div>}
    </div>
  );
}
