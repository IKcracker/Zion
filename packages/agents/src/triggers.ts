import { z } from "zod";

/**
 * Triggers shared by agents and workflows (ZION-090, ZION-091, D-056). Manual runs are always
 * possible; a schedule or event trigger is stored as one `automation_triggers` row per agent or
 * workflow when a version is published.
 */
export const EVENT_TYPES = [
  "ticket.created",
  "ticket.updated",
  "investigation.completed",
  "investigation.failed",
  "agent_run.completed",
  "agent_run.failed",
  "repository.event",
  "integration.failed",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Payload fields a trigger may filter on (exact match; "a,b" matches either). */
export const EVENT_FILTER_KEYS: Record<EventType, readonly string[]> = {
  "ticket.created": ["source", "priority", "category"],
  "ticket.updated": ["status", "previousStatus", "priority"],
  "investigation.completed": [],
  "investigation.failed": [],
  "agent_run.completed": ["agentId", "outcome"],
  "agent_run.failed": ["agentId"],
  "repository.event": ["integrationId", "event"],
  "integration.failed": ["kind"],
};

export const EVENT_LABELS: Record<EventType, string> = {
  "ticket.created": "Ticket created",
  "ticket.updated": "Ticket status or priority changed",
  "investigation.completed": "Investigation completed",
  "investigation.failed": "Investigation failed",
  "agent_run.completed": "Agent run completed",
  "agent_run.failed": "Agent run failed",
  "repository.event": "Repository event (GitHub)",
  "integration.failed": "Integration failure",
};

const timezone = z
  .string()
  .min(1)
  .max(64)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "Unknown time zone.");

export const scheduleSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("interval"), minutes: z.number().int().min(15).max(10_080) }),
  z.object({
    type: z.literal("weekly"),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24-hour)."),
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    timezone,
  }),
]);
export type Schedule = z.infer<typeof scheduleSchema>;

const filters = z.record(z.string().max(40), z.string().max(200)).default({});

export const triggerSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("manual") }),
    z.object({
      kind: z.literal("schedule"),
      schedule: scheduleSchema,
      /** Agents: the task text for each scheduled run. */
      input: z.string().max(4000).default(""),
    }),
    z.object({
      kind: z.literal("event"),
      event: z.enum(EVENT_TYPES),
      filters,
      /** Agents: a template for the run input ({{event.subject}} …); default is the payload. */
      input: z.string().max(4000).default(""),
    }),
  ])
  .superRefine((t, ctx) => {
    if (t.kind !== "event") return;
    const allowed = EVENT_FILTER_KEYS[t.event];
    for (const key of Object.keys(t.filters)) {
      if (!allowed.includes(key)) {
        ctx.addIssue({
          code: "custom",
          path: ["filters", key],
          message: `"${t.event}" cannot be filtered by "${key}".`,
        });
      }
    }
  });
export type TriggerConfig = z.infer<typeof triggerSchema>;

export function eventMatches(filtersIn: Record<string, string>, payload: Record<string, unknown>) {
  return Object.entries(filtersIn).every(([key, expected]) => {
    const value = payload[key];
    if (value === undefined || value === null) return false;
    const options = expected
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return options.length === 0 || options.includes(String(value));
  });
}

// ───────────────────────────── Schedules ─────────────────────────────

/** Wall-clock parts of an instant in a time zone. */
function zonedParts(instant: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
}

/** Offset of `tz` from UTC at `instant`, in milliseconds. */
function offsetMs(instant: Date, tz: string) {
  const p = zonedParts(instant, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The instant a local wall-clock time occurs in `tz` (DST gaps move forward). */
export function zonedTimeToUtc(
  local: { year: number; month: number; day: number; hour: number; minute: number },
  tz: string,
): Date {
  const guess = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  let result = guess - offsetMs(new Date(guess), tz);
  const second = offsetMs(new Date(result), tz);
  result = guess - second;
  return new Date(result);
}

/** Next time a schedule fires strictly after `from` (missed slots are skipped, D-056). */
export function nextRunAt(schedule: Schedule, from: Date): Date {
  if (schedule.type === "interval") return new Date(from.getTime() + schedule.minutes * 60_000);
  const [hour, minute] = schedule.time.split(":").map(Number) as [number, number];
  const today = zonedParts(from, schedule.timezone);
  for (let i = 0; i <= 7; i++) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + i));
    if (!schedule.days.includes(date.getUTCDay())) continue;
    const at = zonedTimeToUtc(
      {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
        hour,
        minute,
      },
      schedule.timezone,
    );
    if (at.getTime() > from.getTime()) return at;
  }
  return new Date(from.getTime() + 7 * 24 * 3600_000);
}

// ───────────────────────────── Templates ─────────────────────────────

/** Value at a dotted path ("steps.review.output.summary"); undefined when absent. */
export function valueAt(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const key of path.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

export const TEMPLATE_REF = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;

/**
 * Replaces {{path}} with values from `context`. No expressions and no code: values are inserted
 * as text (objects as JSON). Inserted values are data; they never become instructions to Zion.
 */
export function renderTemplate(template: string, context: unknown, maxLength = 20_000): string {
  const out = template.replace(TEMPLATE_REF, (_, path: string) => {
    const value = valueAt(context, path);
    if (value === undefined || value === null) return "";
    return typeof value === "string" ? value : JSON.stringify(value);
  });
  return out.length > maxLength ? out.slice(0, maxLength) : out;
}
