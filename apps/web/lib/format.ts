/** Display helpers shared by server-rendered pages. */

const humanise = (value: string) => value.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
export const label = (value: string | null | undefined) => (value ? humanise(value) : "—");

export const ROLE_LABEL: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  manager: "Project manager",
  developer: "Developer",
  support: "Support",
  viewer: "Viewer",
};

export type Tone = "success" | "warning" | "error" | "neutral" | "info";

export const HEALTH_TONE: Record<string, Tone> = {
  on_track: "success",
  at_risk: "warning",
  off_track: "error",
  unknown: "neutral",
};

export function statusTone(status: string): Tone {
  if (["active", "live", "completed", "ongoing_support"].includes(status)) return "success";
  if (["on_hold", "inactive", "uat", "internal_testing"].includes(status)) return "warning";
  if (["cancelled", "archived", "suspended"].includes(status)) return "neutral";
  return "info";
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const dateTimeFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export const formatDate = (value: string | null | undefined) =>
  value ? dateFormat.format(new Date(value)) : "—";
export const formatDateTime = (value: string | null | undefined) =>
  value ? `${dateTimeFormat.format(new Date(value))} UTC` : "—";

export const displayName = (person: { fullName: string | null; email: string }) =>
  person.fullName || person.email;
