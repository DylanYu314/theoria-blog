import { clientIp } from './client-ip';

/**
 * ⭐ Requests per window, per caller. MiO's SlidingWindowLimiter, unchanged in
 * shape - see backend/app/rate_limit.py there.
 *
 * ## Why this carries more weight than the plan assumed
 *
 * §2.7 treats the edge rule as the main defence and this as the supplement.
 * Configuring Cloudflare on 2026-09-15 inverted that: the free plan gives ONE
 * rate-limiting rule, and its shortest period and block duration are both 10
 * seconds - not the 10/minute-block-1-hour the plan assumed. That stops a burst
 * and does nothing about a patient attacker. See issue #56.
 *
 * ## Why a sliding window rather than a fixed one
 *
 * A fixed window lets a caller send the whole allowance at 59.9s and again at
 * 60.1s - twice the limit across a second, which is exactly the shape of a
 * credential-stuffing run. The cost is keeping timestamps instead of a counter,
 * and the list is trimmed on every read so it cannot grow past the allowance.
 *
 * ## Why hand-rolled
 *
 * The requirement is a list and a clock. A dependency here would be a supply
 * chain risk taken on to avoid forty lines.
 */

export interface Bucket {
  limit: number;
  windowSeconds: number;
}

/**
 * ⚠️ Named buckets, so a route asks for one by name rather than inventing
 * numbers at the call site. ⛔ #379: every one has to be used somewhere, and a test
 * says so. `search` sat here for two months with nothing asking it, which read as a
 * limit and was not one. `unfurl` went: it is behind my passkey.
 */
export const BUCKETS = {
  auth: { limit: 10, windowSeconds: 60 },
  likes: { limit: 30, windowSeconds: 3600 },
  /**
   * ⭐ #290. Reading a like count, once per post a reader opens. Its own bucket so that
   * reading never spends the 30 likes an hour, and never the views beacon's 120 either.
   */
  likeCounts: { limit: 240, windowSeconds: 3600 },
  views: { limit: 120, windowSeconds: 3600 },
  search: { limit: 30, windowSeconds: 60 },
} as const satisfies Record<string, Bucket>;

export type BucketName = keyof typeof BUCKETS;

/**
 * ⛔ Exempt, because something operational depends on it answering under load:
 * the container healthcheck, the deploy smoke test and droplet-drift.yml. A
 * limiter that throttles the health route makes the monitoring report an
 * outage it caused.
 */
export const EXEMPT_PATHS = new Set(['/api/health']);

export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();
  private prunedAt = -Infinity;

  constructor(
    readonly limit: number,
    readonly windowSeconds: number,
  ) {}

  /** `null` if allowed, else seconds until the caller may retry. */
  check(key: string, nowSeconds: number): number | null {
    // ⭐ #379. Here and not in a scheduled job: Next loads this file once for the pages and
    // again for the jobs, so a job would tidy a map that nobody is using.
    if (nowSeconds - this.prunedAt >= this.windowSeconds) {
      this.prunedAt = nowSeconds;
      this.prune(nowSeconds);
    }
    const cutoff = nowSeconds - this.windowSeconds;
    const times = (this.hits.get(key) ?? []).filter((t) => t > cutoff);

    if (times.length >= this.limit) {
      this.hits.set(key, times);
      // The oldest hit is what has to age out for a slot to open.
      return Math.max(0, times[0]! + this.windowSeconds - nowSeconds);
    }

    times.push(nowSeconds);
    this.hits.set(key, times);
    return null;
  }

  /** Drop a caller's history. For tests, and for a successful sign-in. */
  forget(key: string): void {
    this.hits.delete(key);
  }

  /**
   * ⚠️ Without this the map grows one entry per distinct caller, for the life
   * of the process. A blog behind Cloudflare sees a lot of distinct addresses.
   */
  prune(nowSeconds: number): void {
    for (const [key, times] of this.hits) {
      if (times.every((t) => t <= nowSeconds - this.windowSeconds)) this.hits.delete(key);
    }
  }

  get size(): number {
    return this.hits.size;
  }
}

const limiters = new Map<BucketName, SlidingWindowLimiter>();

export function limiterFor(name: BucketName): SlidingWindowLimiter {
  let limiter = limiters.get(name);
  if (!limiter) {
    limiter = new SlidingWindowLimiter(BUCKETS[name].limit, BUCKETS[name].windowSeconds);
    limiters.set(name, limiter);
  }
  return limiter;
}

/** Only for tests, so one case cannot leak state into the next. */
export function resetLimiters(): void {
  limiters.clear();
}

/**
 * ⛔ Whole seconds, rounded UP, never zero. A client told to wait 0 seconds
 * retries immediately and is refused again - which turns a rate limit into a
 * busy loop, on both ends.
 */
export function retryAfterSeconds(retry: number): number {
  return Math.max(1, Math.floor(retry) + 1);
}

/**
 * ⭐ #379. Who is counted. An IPv4 address is one caller. An IPv6 one is not: a home
 * connection is handed a whole /64, which is more addresses than anybody can use up, so
 * counting each of them alone is no limit at all. The first four groups are the /64.
 */
export function networkOf(ip: string): string {
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head = '', tail] = ip.toLowerCase().split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail ? tail.split(':') : [];
  const missing = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const groups = [...left, ...Array<string>(missing).fill('0'), ...right].slice(0, 4);
  return `${groups.map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

export interface LimitDecision {
  allowed: boolean;
  retryAfter: number;
  key: string;
}

export function checkRateLimit(
  name: BucketName,
  headers: Headers,
  path: string,
  nowSeconds: number = Date.now() / 1000,
): LimitDecision {
  const key = networkOf(clientIp(headers));

  if (EXEMPT_PATHS.has(path)) return { allowed: true, retryAfter: 0, key };

  const retry = limiterFor(name).check(`${name}:${key}`, nowSeconds);
  if (retry === null) return { allowed: true, retryAfter: 0, key };

  return { allowed: false, retryAfter: retryAfterSeconds(retry), key };
}

/** The 429 a refused caller gets. Shaped here so every route agrees. */
export function tooManyRequests(retryAfter: number): Response {
  return new Response(JSON.stringify({ error: 'too many requests' }), {
    status: 429,
    headers: {
      'content-type': 'application/json',
      'retry-after': String(retryAfter),
      'cache-control': 'no-store',
    },
  });
}
