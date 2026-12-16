import { timingSafeEqual } from "node:crypto";
import { monitorEventLoopDelay } from "node:perf_hooks";

/**
 * Metrics in the Prometheus text format (ZION-123), without a client library: request counts and
 * durations by route pattern, process health, and whatever gauges the service adds (queue depth).
 * Labels are route patterns and status codes only, never ids or tenant names, so the output is
 * low-cardinality and safe to hand to a monitoring system.
 */
export interface Gauge {
  name: string;
  help: string;
  /** One sample per label set. */
  samples: { labels?: Record<string, string>; value: number }[];
}

const BUCKETS = [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

const escapeLabel = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
const labelText = (labels: Record<string, string>) => {
  const entries = Object.entries(labels);
  return entries.length === 0
    ? ""
    : `{${entries.map(([k, v]) => `${k}="${escapeLabel(v)}"`).join(",")}}`;
};

export function createMetrics(service: string) {
  const requests = new Map<string, { labels: Record<string, string>; count: number }>();
  const durations = new Map<
    string,
    { labels: Record<string, string>; buckets: number[]; sum: number; count: number }
  >();
  const loop = monitorEventLoopDelay({ resolution: 20 });
  loop.enable();

  return {
    /** Records one finished request. `route` must be the route pattern, not the URL. */
    observe(method: string, route: string, status: number, seconds: number) {
      const labels = { service, method, route, status: String(status) };
      const key = `${method} ${route} ${status}`;
      const entry = requests.get(key) ?? { labels, count: 0 };
      entry.count++;
      requests.set(key, entry);

      const dKey = `${method} ${route}`;
      const d = durations.get(dKey) ?? {
        labels: { service, method, route },
        buckets: BUCKETS.map(() => 0),
        sum: 0,
        count: 0,
      };
      BUCKETS.forEach((le, i) => {
        if (seconds <= le) d.buckets[i]!++;
      });
      d.sum += seconds;
      d.count++;
      durations.set(dKey, d);
    },

    render(extra: Gauge[] = []): string {
      const lines: string[] = [];
      lines.push(
        "# HELP zion_http_requests_total Finished HTTP requests.",
        "# TYPE zion_http_requests_total counter",
      );
      for (const r of requests.values())
        lines.push(`zion_http_requests_total${labelText(r.labels)} ${r.count}`);

      lines.push(
        "# HELP zion_http_request_duration_seconds Time from request to response.",
        "# TYPE zion_http_request_duration_seconds histogram",
      );
      for (const d of durations.values()) {
        BUCKETS.forEach((le, i) =>
          lines.push(
            `zion_http_request_duration_seconds_bucket${labelText({ ...d.labels, le: String(le) })} ${d.buckets[i]}`,
          ),
        );
        lines.push(
          `zion_http_request_duration_seconds_bucket${labelText({ ...d.labels, le: "+Inf" })} ${d.count}`,
          `zion_http_request_duration_seconds_sum${labelText(d.labels)} ${d.sum.toFixed(6)}`,
          `zion_http_request_duration_seconds_count${labelText(d.labels)} ${d.count}`,
        );
      }

      const memory = process.memoryUsage();
      const builtIn: Gauge[] = [
        {
          name: "zion_process_resident_memory_bytes",
          help: "Resident memory of the process.",
          samples: [{ value: memory.rss }],
        },
        {
          name: "zion_process_heap_used_bytes",
          help: "JavaScript heap in use.",
          samples: [{ value: memory.heapUsed }],
        },
        {
          name: "zion_process_uptime_seconds",
          help: "Seconds since the process started.",
          samples: [{ value: Math.round(process.uptime()) }],
        },
        {
          name: "zion_event_loop_delay_p99_seconds",
          help: "99th percentile event loop delay since the last scrape.",
          samples: [
            { value: Number.isFinite(loop.percentile(99)) ? loop.percentile(99) / 1e9 : 0 },
          ],
        },
      ];
      loop.reset();
      for (const gauge of [...builtIn, ...extra]) {
        lines.push(`# HELP ${gauge.name} ${gauge.help}`, `# TYPE ${gauge.name} gauge`);
        for (const sample of gauge.samples)
          lines.push(`${gauge.name}${labelText({ service, ...sample.labels })} ${sample.value}`);
      }
      return `${lines.join("\n")}\n`;
    },

    close() {
      loop.disable();
    },
  };
}

/** Constant-time check of an `Authorization: Bearer` header against the configured token. */
export function bearerMatches(header: string | undefined, token: string): boolean {
  const given = header?.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}
