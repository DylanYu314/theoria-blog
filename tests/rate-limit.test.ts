import { globSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BUCKETS,
  EXEMPT_PATHS,
  SlidingWindowLimiter,
  checkRateLimit,
  limiterFor,
  networkOf,
  resetLimiters,
  retryAfterSeconds,
  tooManyRequests,
} from '../src/lib/rate-limit';
import { UNKNOWN_CLIENT, clientIp } from '../src/lib/client-ip';

afterEach(() => resetLimiters());

const headers = (values: Record<string, string>) => new Headers(values);

// ---------------------------------------------------------------------------
// ⛔ Who is calling - the mistake that turns a defence into a DoS
// ---------------------------------------------------------------------------

describe('clientIp', () => {
  it('prefers CF-Connecting-IP', () => {
    expect(clientIp(headers({ 'cf-connecting-ip': '203.0.113.7' }))).toBe('203.0.113.7');
  });

  it('falls back to the LEFT-MOST X-Forwarded-For', () => {
    // ⛔ Left-most is the original client. Right-most is the nearest proxy,
    // which behind Caddy is Caddy - and would bucket every visitor together.
    expect(clientIp(headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1, 172.16.0.1' }))).toBe(
      '203.0.113.7',
    );
  });

  it('prefers Cloudflare even when both are present', () => {
    const value = clientIp(
      headers({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.9' }),
    );
    expect(value).toBe('203.0.113.7');
  });

  it('⛔ never returns a proxy address as the key', () => {
    // The assertion this file exists for. If this returned the last hop, one
    // noisy caller would lock out everybody - a denial of service implemented
    // as a defence against one.
    const key = clientIp(headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }));
    expect(key).not.toBe('10.0.0.1');
    expect(key).not.toBe('172.16.0.1');
  });

  it('is a single shared bucket when nothing identifies the caller', () => {
    // Strict rather than permissive: a legitimate user might be limited; an
    // attacker is not let through.
    expect(clientIp(new Headers())).toBe(UNKNOWN_CLIENT);
    expect(clientIp(headers({ 'x-forwarded-for': '  ' }))).toBe(UNKNOWN_CLIENT);
  });
});

// ---------------------------------------------------------------------------
// The window, both directions
// ---------------------------------------------------------------------------

describe('SlidingWindowLimiter', () => {
  it('⛔ allows up to the limit - the control', () => {
    // Without this, a limiter that refused everything would pass every
    // assertion below and look like perfect security.
    const limiter = new SlidingWindowLimiter(10, 60);
    for (let i = 0; i < 10; i++) {
      expect(limiter.check('a', 1000), `request ${i + 1} of 10`).toBeNull();
    }
  });

  it('refuses the one after that', () => {
    const limiter = new SlidingWindowLimiter(10, 60);
    for (let i = 0; i < 10; i++) limiter.check('a', 1000);
    expect(limiter.check('a', 1000)).not.toBeNull();
  });

  it('⭐ slides rather than resetting on a boundary', () => {
    // A FIXED window lets a caller send the whole allowance at 59.9s and again
    // at 60.1s - twice the limit across a second, which is the shape of a
    // credential-stuffing run.
    const limiter = new SlidingWindowLimiter(10, 60);
    for (let i = 0; i < 10; i++) limiter.check('a', 1000);

    // Still refused just before the oldest hit ages out.
    expect(limiter.check('a', 1059)).not.toBeNull();
    // Allowed once it has.
    expect(limiter.check('a', 1061)).toBeNull();
  });

  it('keeps callers in separate buckets', () => {
    const limiter = new SlidingWindowLimiter(2, 60);
    limiter.check('a', 1000);
    limiter.check('a', 1000);
    expect(limiter.check('a', 1000)).not.toBeNull();
    // ⛔ b must be unaffected, or one caller can lock out everyone.
    expect(limiter.check('b', 1000)).toBeNull();
  });

  it('reports how long to wait, counting from the OLDEST hit', () => {
    const limiter = new SlidingWindowLimiter(1, 60);
    limiter.check('a', 1000);
    expect(limiter.check('a', 1010)).toBeCloseTo(50, 5);
  });

  it('forgets a caller on request', () => {
    const limiter = new SlidingWindowLimiter(1, 60);
    limiter.check('a', 1000);
    expect(limiter.check('a', 1000)).not.toBeNull();
    limiter.forget('a');
    expect(limiter.check('a', 1000)).toBeNull();
  });

  it('⚠️ prunes, or the map grows one entry per address forever', () => {
    const limiter = new SlidingWindowLimiter(5, 60);
    for (let i = 0; i < 100; i++) limiter.check(`caller-${i}`, 1000);
    expect(limiter.size).toBe(100);

    limiter.prune(1000 + 61);
    expect(limiter.size).toBe(0);

    // ⛔ The control: pruning must NOT drop a caller still inside the window.
    limiter.check('recent', 2000);
    limiter.prune(2000 + 1);
    expect(limiter.size).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// ⛔ Retry-After is never zero
// ---------------------------------------------------------------------------

describe('retryAfterSeconds', () => {
  it('never returns 0', () => {
    // A client told to wait 0 seconds retries immediately and is refused
    // again, which turns a rate limit into a busy loop on both ends.
    for (const value of [0, 0.0001, 0.4, 0.9]) {
      expect(retryAfterSeconds(value), `for ${value}`).toBeGreaterThanOrEqual(1);
    }
  });

  it('rounds up rather than down', () => {
    // Rounding down tells the caller to retry before a slot exists.
    expect(retryAfterSeconds(5.2)).toBe(6);
    expect(retryAfterSeconds(59.9)).toBe(60);
  });
});

// ---------------------------------------------------------------------------
// The buckets and the route-level check
// ---------------------------------------------------------------------------

describe('checkRateLimit', () => {
  const auth = headers({ 'cf-connecting-ip': '203.0.113.7' });

  it('⛔ allows the first ten auth requests in a minute - the control', () => {
    for (let i = 0; i < BUCKETS.auth.limit; i++) {
      expect(checkRateLimit('auth', auth, '/api/auth/login', 1000).allowed).toBe(true);
    }
  });

  it('refuses the eleventh, with a usable Retry-After', () => {
    for (let i = 0; i < BUCKETS.auth.limit; i++) {
      checkRateLimit('auth', auth, '/api/auth/login', 1000);
    }
    const decision = checkRateLimit('auth', auth, '/api/auth/login', 1000);
    expect(decision.allowed).toBe(false);
    expect(decision.retryAfter).toBeGreaterThanOrEqual(1);
  });

  it('counts every auth route into ONE bucket', () => {
    // ⚠️ Otherwise ten tries at login plus ten at recovery is twenty attempts a
    // minute, and the limit means nothing.
    for (let i = 0; i < BUCKETS.auth.limit; i++) {
      checkRateLimit('auth', auth, '/api/auth/login', 1000);
    }
    expect(checkRateLimit('auth', auth, '/api/auth/recovery', 1000).allowed).toBe(false);
  });

  it('keeps buckets separate from each other', () => {
    for (let i = 0; i < BUCKETS.auth.limit; i++) {
      checkRateLimit('auth', auth, '/api/auth/login', 1000);
    }
    // Being over the auth limit must not throttle search.
    expect(checkRateLimit('search', auth, '/api/search', 1000).allowed).toBe(true);
  });

  it('⛔ exempts /api/health, whatever the caller has done', () => {
    // The healthcheck, the deploy smoke test and droplet-drift.yml all depend
    // on this answering. A limiter that throttled it would make the monitoring
    // report an outage it had caused.
    for (let i = 0; i < 500; i++) {
      expect(checkRateLimit('auth', auth, '/api/health', 1000).allowed).toBe(true);
    }
    expect(EXEMPT_PATHS.has('/api/health')).toBe(true);
  });

  it('shares nothing between two different callers', () => {
    const other = headers({ 'cf-connecting-ip': '198.51.100.9' });
    for (let i = 0; i < BUCKETS.auth.limit; i++) {
      checkRateLimit('auth', auth, '/api/auth/login', 1000);
    }
    expect(checkRateLimit('auth', other, '/api/auth/login', 1000).allowed).toBe(true);
  });

  it('returns the same limiter instance for a bucket', () => {
    expect(limiterFor('auth')).toBe(limiterFor('auth'));
    expect(limiterFor('auth')).not.toBe(limiterFor('search'));
  });
});

describe('the 429 response', () => {
  it('carries Retry-After and is never cached', () => {
    const response = tooManyRequests(7);
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('7');
    // ⛔ A cached 429 would lock a caller out past their own limit.
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});

// ---------------------------------------------------------------------------
// ⭐ The wiring - a limiter nothing calls is a limiter that does nothing
// ---------------------------------------------------------------------------

function authRoutes(): string[] {
  const dir = 'src/app/api/auth';
  const out: string[] = [];
  const walk = (d: string) => {
    for (const entry of readdirSync(d)) {
      const path = join(d, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (entry === 'route.ts') out.push(path.split(/[\\/]/).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

describe('every auth route is actually limited', () => {
  const routes = authRoutes();

  it('⛔ found auth routes to check - the control', () => {
    // A walk that stopped matching would make the assertion below trivially
    // true, which is indistinguishable from an app with no auth routes.
    expect(routes.length).toBeGreaterThanOrEqual(4);
  });

  it('each one calls checkRateLimit', () => {
    for (const route of routes) {
      const code = readFileSync(route, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/.*$/gm, '$1');
      expect(code, `${route} does not rate-limit`).toMatch(/checkRateLimit\s*\(/);
    }
  });

  it('⚠️ limits BEFORE parsing the body or checking the origin', () => {
    /**
     * A caller sending thousands of requests should cost a map lookup, not a
     * JSON parse and an argon2 verification.
     *
     * ⛔ Import lines are stripped first. Without that, indexOf('checkRateLimit')
     * finds the IMPORT - which is on line 4 and therefore always before
     * everything - so this passed with the call moved below both the origin
     * check and the body parse. Found by making exactly that change and
     * watching it stay green. The fourth time in a day that a scan matched the
     * wrong occurrence of the right word.
     */
    for (const route of routes) {
      const body = readFileSync(route, 'utf8')
        .split('\n')
        .filter((line) => !/^\s*import\b/.test(line))
        .join('\n');

      const limit = body.indexOf('checkRateLimit(');
      const origin = body.indexOf('assertSameOrigin(request');
      const parse = body.indexOf('request.json()');

      expect(limit, `${route}: never calls checkRateLimit()`).toBeGreaterThan(-1);
      if (origin > -1) expect(limit, `${route}: limit after origin check`).toBeLessThan(origin);
      if (parse > -1) expect(limit, `${route}: limit after body parse`).toBeLessThan(parse);
    }
  });
});

/** ⭐ #379. */
describe('a limit nobody asks is not a limit', () => {
  const source = globSync('src/**/*.ts').map((file) => readFileSync(file, 'utf8')).join('\n');
  it.each(Object.keys(BUCKETS))('%s is used somewhere', (name) => {
    expect(source).toContain(`checkRateLimit('${name}'`);
  });
});

describe('the map does not grow for ever', () => {
  it('⛔ addresses from a finished window are gone, without anybody calling prune', () => {
    const limiter = new SlidingWindowLimiter(5, 60);
    for (let i = 0; i < 1000; i++) limiter.check(`old-${i}`, 1000);
    expect(limiter.size).toBe(1000);
    limiter.check('new', 1061);
    expect(limiter.size).toBe(1);
  });

  it('⛔ and one still inside its window keeps its count', () => {
    const limiter = new SlidingWindowLimiter(1, 60);
    limiter.check('first', 1000);
    limiter.check('busy', 1050);
    limiter.check('other', 1061);
    expect(limiter.check('busy', 1062)).not.toBeNull();
  });
});

describe('who is counted', () => {
  it.each([
    ['203.0.113.7', '203.0.113.7'],
    ['2001:db8:1:2:aaaa:bbbb:cccc:dddd', '2001:db8:1:2::/64'],
    ['2001:0DB8:0001:0002::1', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['::ffff:203.0.113.7', '::ffff:203.0.113.7'],
    ['unknown', 'unknown'],
  ])('%s is %s', (ip, network) => {
    expect(networkOf(ip)).toBe(network);
  });

  it('⛔ a new address from the same home connection is not a new caller; one from next door is', () => {
    resetLimiters();
    const from = (ip: string) => checkRateLimit('auth', new Headers({ 'cf-connecting-ip': ip }), '/x', 1000).allowed;
    for (let i = 0; i < 10; i++) expect(from(`2001:db8:1:2::${i}`)).toBe(true);
    expect(from('2001:db8:1:2::ffff')).toBe(false);
    expect(from('2001:db8:1:3::1')).toBe(true);
  });
});
