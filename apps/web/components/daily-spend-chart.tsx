"use client";

import { cn } from "@zion/ui/lib/utils";
import { useState } from "react";
import { formatUsd } from "@/lib/format";

interface Day {
  day: string;
  costUsd: number;
}

/** A clean axis maximum (1, 2, 2.5 or 5 × 10ⁿ) at or above the largest value. */
function niceMax(value: number) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * power >= value) ?? 10;
  return step * power;
}

const dayLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

/**
 * Estimated AI cost per day this month (ZION-103): one series, so one colour and no legend.
 * Every day of the month so far gets a slot (no usage = no bar); each slot is the hover and
 * focus target and its value is also in the table view beside the chart.
 */
export function DailySpendChart({ monthStart, daily }: { monthStart: string; daily: Day[] }) {
  const [active, setActive] = useState<number | null>(null);
  const byDay = new Map(daily.map((d) => [d.day, d.costUsd]));
  const start = new Date(monthStart);
  const today = new Date();
  const days: Day[] = [];
  for (
    let d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
    d <= today;
    d = new Date(d.getTime() + 86_400_000)
  ) {
    const key = d.toISOString().slice(0, 10);
    days.push({ day: key, costUsd: byDay.get(key) ?? 0 });
  }
  const max = niceMax(Math.max(0, ...days.map((d) => d.costUsd)));
  const ticks = [max, (max * 3) / 4, max / 2, max / 4, 0];
  const shown = active === null ? null : days[active];

  return (
    <figure className="grid gap-2">
      <div className="grid grid-cols-[4rem_1fr] gap-2">
        <div className="relative h-44 text-right text-xs tabular-nums text-muted-foreground">
          {ticks.map((t, i) => (
            <span
              key={t}
              className="absolute right-0 -translate-y-1/2"
              style={{ top: `${(i / (ticks.length - 1)) * 100}%` }}
            >
              {formatUsd(t)}
            </span>
          ))}
        </div>
        <div className="relative h-44" onPointerLeave={() => setActive(null)}>
          {ticks.map((t, i) => (
            <div
              key={t}
              aria-hidden
              className="absolute inset-x-0 border-t border-border"
              style={{ top: `${(i / (ticks.length - 1)) * 100}%` }}
            />
          ))}
          <div className="absolute inset-0 flex items-end gap-0.5">
            {days.map((d, i) => (
              <div
                key={d.day}
                role="img"
                tabIndex={0}
                aria-label={`${dayLabel(d.day)}: ${formatUsd(d.costUsd)}`}
                className="group flex h-full min-w-0 flex-1 items-end justify-center outline-none"
                onPointerEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
              >
                <div
                  className={cn(
                    "w-full max-w-6 rounded-t bg-primary transition-opacity",
                    active === i ? "opacity-80" : "opacity-100",
                    "group-focus-visible:ring-2 group-focus-visible:ring-ring",
                  )}
                  style={{ height: `${(d.costUsd / max) * 100}%` }}
                />
              </div>
            ))}
          </div>
          {shown && active !== null && (
            <div
              role="status"
              className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-md border border-border bg-surface px-2 py-1 text-xs shadow-sm"
              style={{
                left: `${Math.min(90, Math.max(10, ((active + 0.5) / days.length) * 100))}%`,
              }}
            >
              <p className="font-semibold tabular-nums">{formatUsd(shown.costUsd)}</p>
              <p className="text-muted-foreground">{dayLabel(shown.day)}</p>
            </div>
          )}
        </div>
      </div>
      <div className="grid grid-cols-[4rem_1fr] gap-2 text-xs text-muted-foreground">
        <span />
        <div className="flex justify-between">
          <span>{days[0] ? dayLabel(days[0].day) : ""}</span>
          <span>{days.length > 1 ? dayLabel(days[days.length - 1]!.day) : ""}</span>
        </div>
      </div>
      <figcaption className="sr-only">
        Estimated AI cost per day this month, in US dollars. The table below lists each day.
      </figcaption>
    </figure>
  );
}
