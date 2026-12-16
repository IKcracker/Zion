/**
 * Fixed-window request limiter, in memory (ZION-111). Per process: with N API instances the
 * effective limit is up to N × limit, so production also needs edge limits (LAUNCH_RUNBOOK §5).
 */
export interface RateLimiter {
  /** Counts one request for `key`; `retryAfterSeconds` is set when it is over the limit. */
  hit(key: string): { allowed: boolean; remaining: number; retryAfterSeconds: number };
}

export function createRateLimiter(options: {
  limit: number;
  windowMs?: number;
  now?: () => number;
}): RateLimiter {
  const windowMs = options.windowMs ?? 60_000;
  const now = options.now ?? Date.now;
  let windowStart = 0;
  let counts = new Map<string, number>();
  return {
    hit(key) {
      const time = now();
      // A new window drops every counter at once, so memory is bounded by one window's callers.
      if (time - windowStart >= windowMs) {
        windowStart = time - (time % windowMs);
        counts = new Map();
      }
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      const allowed = count <= options.limit;
      return {
        allowed,
        remaining: Math.max(0, options.limit - count),
        retryAfterSeconds: allowed ? 0 : Math.ceil((windowStart + windowMs - time) / 1000),
      };
    },
  };
}
