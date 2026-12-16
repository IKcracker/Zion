import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { AutoRefresh } from "@/components/auto-refresh";
import { EXPORT_TONE, formatBytes, formatDateTime, label } from "@/lib/format";
import type { DataExport } from "@/lib/types";

/** Export history with download links (ZION-110). Refreshes while an export is being built. */
export function ExportList({ exports }: { exports: DataExport[] }) {
  if (exports.length === 0) return <EmptyState title="No exports yet" />;
  const building = exports.some((e) => e.status === "queued" || e.status === "running");
  return (
    <>
      <AutoRefresh active={building} intervalMs={4000} />
      <ul className="divide-y divide-border text-sm">
        {exports.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <StatusBadge tone={EXPORT_TONE[e.status]}>{label(e.status)}</StatusBadge>
            <span className="text-muted-foreground">Requested {formatDateTime(e.createdAt)}</span>
            {e.status === "failed" && e.error && (
              <span className="text-destructive">{e.error}</span>
            )}
            {e.status === "ready" && (
              <span className="ml-auto flex items-center gap-3">
                <span className="text-xs text-muted-foreground">
                  {e.sizeBytes !== null ? formatBytes(e.sizeBytes) : ""} · available until{" "}
                  {formatDateTime(e.expiresAt)}
                </span>
                <a
                  className="text-primary hover:underline"
                  href={`/api/exports/${e.id}`}
                  download
                  title={e.sha256 ? `SHA-256 ${e.sha256}` : undefined}
                >
                  Download
                </a>
              </span>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
