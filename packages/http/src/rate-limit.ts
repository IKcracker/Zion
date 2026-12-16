/**
 * Fixed-window request limiters (ZION-111, ZION-122).
 *
 * `createRateLimiter` counts in memory, per process. `createSharedRateLimiter` counts in a shared
 * store (Redis) so the limit holds across instances, and falls back to the in-memory limiter when
 * the store is slow or away: a Redis outage must never take the API down with it, and requests
 * stay limited per instance meanwhile.
 */
export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** Set when the request is over the limit. */
  retryAfterSeconds: number;
}

export interface RateLimiter {
  /** Counts one request for `key`. */
  hit(key: string): RateLimitResult | Promise<RateLimitResult>;
}

/** The in-memory limiter answers at once. */
export interface SyncRateLimiter extends RateLimiter {
  hit(key: string): RateLimitResult;
}

export function createRateLimiter(options: {
  limit: number;
  windowMs?: number;
  now?: () => number;
}): SyncRateLimiter {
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

/** A counter that adds one to `key` and returns the new count; the key expires after `ttlMs`. */
export interface CounterStore {
  /** False while the store cannot answer (disconnected): the limiter then counts in memory. */
  ready(): boolean;
  increment(key: string, ttlMs: number): Promise<number>;
}

/** The part of an ioredis client this needs; typed structurally so this package stays Redis-free. */
export interface RedisLike {
  status: string;
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
}

const INCREMENT = `local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return n`;

export function redisCounterStore(redis: RedisLike): CounterStore {
  return {
    ready: () => redis.status === "ready",
    async increment(key, ttlMs) {
      return Number(await redis.eval(INCREMENT, 1, key, ttlMs));
    },
  };
}

export function createSharedRateLimiter(options: {
  limit: number;
  store: CounterStore;
  /** Separates limiters that share a store, e.g. "user" and "ip". */
  scope: string;
  windowMs?: number;
  /** How long to wait for the store before counting in memory instead. */
  timeoutMs?: number;
  now?: () => number;
  /** Called when the store failed or timed out (for a log line or a metric). */
  onFallback?: (error: unknown) => void;
}): RateLimiter {
  const windowMs = options.windowMs ?? 60_000;
  const timeoutMs = options.timeoutMs ?? 150;
  const now = options.now ?? Date.now;
  const local = createRateLimiter({ limit: options.limit, windowMs, now });
  return {
    async hit(key) {
      if (!options.store.ready()) return local.hit(key);
      const time = now();
      const windowStart = time - (time % windowMs);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        // The window is part of the key, so every instance agrees on when it ends.
        const count = await Promise.race([
          options.store.increment(`zion:rl:${options.scope}:${windowStart}:${key}`, windowMs),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("rate limit store timed out")), timeoutMs);
          }),
        ]);
        const allowed = count <= options.limit;
        return {
          allowed,
          remaining: Math.max(0, options.limit - count),
          retryAfterSeconds: allowed ? 0 : Math.ceil((windowStart + windowMs - time) / 1000),
        };
      } catch (error) {
        options.onFallback?.(error);
        return local.hit(key);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
