import crypto from "node:crypto";

/**
 * In-memory API guards (rate limiting, concurrency gating, deterministic LRU cache).
 * NOTE: All limits and caches are per Node.js process instance. On multi-instance
 * or serverless platforms (e.g. Vercel), each instance tracks its own buckets and cache.
 */

export const APP_VERSION = process.env.APP_VERSION ?? "1.0.0";

function envInt(name: string, fallback: number, min = 1, max = 10_000): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

/** Extract client IP from first hop of x-forwarded-for, x-real-ip, or fallback. */
export function getClientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  return "local-fallback";
}

/* ---------------- Token-bucket rate limiter ---------------- */

interface Bucket {
  tokens: number;
  lastRefillMs: number;
}

export class TokenBucketLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly capacity: number;
  private readonly refillPerMs: number;
  private readonly maxBuckets: number;

  constructor(requestsPerMinute: number, maxBuckets = 10_000) {
    this.capacity = Math.max(1, requestsPerMinute);
    this.refillPerMs = this.capacity / 60_000;
    this.maxBuckets = maxBuckets;
  }

  consume(
    key: string,
    nowMs = Date.now(),
  ): { allowed: true } | { allowed: false; retryAfterSec: number } {
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxBuckets) {
        this.prune(nowMs);
      }
      b = { tokens: this.capacity, lastRefillMs: nowMs };
      this.buckets.set(key, b);
    } else {
      const elapsed = Math.max(0, nowMs - b.lastRefillMs);
      b.tokens = Math.min(this.capacity, b.tokens + elapsed * this.refillPerMs);
      b.lastRefillMs = nowMs;
    }

    if (b.tokens >= 1) {
      b.tokens -= 1;
      return { allowed: true };
    }
    const missing = 1 - b.tokens;
    const waitMs = missing / this.refillPerMs;
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)) };
  }

  private prune(nowMs: number): void {
    const staleMs = 5 * 60_000;
    for (const [k, v] of this.buckets) {
      if (nowMs - v.lastRefillMs > staleMs) this.buckets.delete(k);
    }
    if (this.buckets.size >= this.maxBuckets) {
      const firstKey = this.buckets.keys().next().value;
      if (firstKey !== undefined) this.buckets.delete(firstKey);
    }
  }
}

/* ---------------- Bounded concurrency gate ---------------- */

export class ConcurrencyGate {
  private active = 0;
  private readonly queue: Array<{ resolve: (release: () => void) => void; timer: ReturnType<typeof setTimeout> }> = [];

  constructor(
    private readonly maxConcurrent: number,
    private readonly maxQueue = 8,
    private readonly queueTimeoutMs = 10_000,
  ) {}

  get stats(): { active: number; queued: number } {
    return { active: this.active, queued: this.queue.length };
  }

  acquire(): Promise<{ ok: true; release: () => void } | { ok: false; retryAfterSec: number }> {
    if (this.active < this.maxConcurrent) {
      this.active++;
      return Promise.resolve({ ok: true, release: this.makeRelease() });
    }
    if (this.queue.length >= this.maxQueue) {
      return Promise.resolve({ ok: false, retryAfterSec: 2 });
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const idx = this.queue.findIndex((item) => item.timer === timer);
        if (idx >= 0) this.queue.splice(idx, 1);
        resolve({ ok: false, retryAfterSec: 3 });
      }, this.queueTimeoutMs);
      this.queue.push({
        timer,
        resolve: (release) => resolve({ ok: true, release }),
      });
    });
  }

  private makeRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.queue.shift();
      if (next) {
        clearTimeout(next.timer);
        next.resolve(this.makeRelease());
      } else {
        this.active = Math.max(0, this.active - 1);
      }
    };
  }
}

/* ---------------- Byte- & entry-bounded LRU cache ---------------- */

export class ByteLruCache {
  private readonly map = new Map<string, { body: string; bytes: number }>();
  private totalBytes = 0;

  constructor(
    private readonly maxEntries = 200,
    private readonly maxBytes = 50 * 1024 * 1024,
  ) {}

  get size(): number {
    return this.map.size;
  }

  get bytes(): number {
    return this.totalBytes;
  }

  get(key: string): string | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    // Refresh recency
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.body;
  }

  set(key: string, body: string): void {
    const bytes = Buffer.byteLength(body, "utf8");
    if (bytes > this.maxBytes) return;
    const prev = this.map.get(key);
    if (prev) {
      this.totalBytes -= prev.bytes;
      this.map.delete(key);
    }
    this.map.set(key, { body, bytes });
    this.totalBytes += bytes;
    while (this.map.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      const o = this.map.get(oldest)!;
      this.totalBytes -= o.bytes;
      this.map.delete(oldest);
    }
  }
}

export function hashCacheKey(payload: unknown, worldMtimeMs: number, version = APP_VERSION): string {
  return crypto
    .createHash("sha256")
    .update(`${version}:${worldMtimeMs}:${JSON.stringify(payload)}`)
    .digest("hex");
}

/* ---------------- Shared process-wide instances ---------------- */

const g = globalThis as typeof globalThis & {
  __flSimLimiter?: TokenBucketLimiter;
  __flEvalLimiter?: TokenBucketLimiter;
  __flCellLimiter?: TokenBucketLimiter;
  __flSimGate?: ConcurrencyGate;
  __flSimCache?: ByteLruCache;
  __flEvalRunning?: boolean;
};

export function getCellSpreadLimiter(): TokenBucketLimiter {
  if (!g.__flCellLimiter) {
    g.__flCellLimiter = new TokenBucketLimiter(envInt("CELL_SPREAD_RATE_LIMIT_PER_MIN", 180, 1, 2000));
  }
  return g.__flCellLimiter;
}

export function getSimLimiter(): TokenBucketLimiter {
  if (!g.__flSimLimiter) {
    g.__flSimLimiter = new TokenBucketLimiter(envInt("SIMULATE_RATE_LIMIT_PER_MIN", 30, 1, 1000));
  }
  return g.__flSimLimiter;
}

export function getEvalLimiter(): TokenBucketLimiter {
  if (!g.__flEvalLimiter) {
    g.__flEvalLimiter = new TokenBucketLimiter(envInt("EVALUATE_RATE_LIMIT_PER_MIN", 5, 1, 200));
  }
  return g.__flEvalLimiter;
}

export function getSimGate(): ConcurrencyGate {
  if (!g.__flSimGate) {
    g.__flSimGate = new ConcurrencyGate(
      envInt("MAX_CONCURRENT_SIM", 2, 1, 16),
      envInt("MAX_SIM_QUEUE", 8, 0, 64),
      envInt("SIM_QUEUE_TIMEOUT_MS", 10_000, 100, 60_000),
    );
  }
  return g.__flSimGate;
}

export function getSimCache(): ByteLruCache {
  if (!g.__flSimCache) {
    g.__flSimCache = new ByteLruCache(200, 50 * 1024 * 1024);
  }
  return g.__flSimCache;
}

export function tryAcquireEvalLock(): boolean {
  if (g.__flEvalRunning) return false;
  g.__flEvalRunning = true;
  return true;
}

export function releaseEvalLock(): void {
  g.__flEvalRunning = false;
}
