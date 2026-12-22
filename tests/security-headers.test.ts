import { afterEach, describe, expect, it, vi } from 'vitest';
import { CSP_HEADER, CSP_REPORT_ONLY, cspFor, securityHeaders } from '../src/lib/csp';
import { playerUrl } from '../src/app/(public)/YouTubeFacade';
import {
  ADMIN_PROBE_PATHS,
  MINIMUM_PROBES,
  OUTSIDE_PROXY_MATCHER,
  PUBLIC_PROBE_PATHS,
  checkSecurityHeaders,
  directive,
} from '../src/guards/security-headers';
import type { HeaderProbe } from '../src/guards/security-headers';
import { config } from '../src/proxy';
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from 'next/constants';
import { headersFor } from '../next.config';
import { endpoint, mediaConfig } from '../src/media/r2';

/**
 * ⭐ Issue #225. Fourteen files name `style-src 'self'` as the constraint they are
 * honouring — ADR-0003 exists entirely so any colour is possible without giving it up,
 * #121 converts inline styles to classes for it, #123 chose MathML partly for it, Shiki
 * highlights by class for it, and the sanitiser refuses `style` attributes for it.
 *
 * ⛔ And no response carried the header. Measured on the edge, on the origin and on a
 * post page, and confirmed by me independently. An architectural programme, executed
 * across ten source files and three issues, for a header that was never sent.
 *
 * ⚠️ WHAT THIS FILE CANNOT DO. These are unit tests over a policy STRING and a verdict
 * function. The thing that actually matters is what the container sends, and that is
 * `src/guards/cli-security-headers.ts` run against a running build — the #199 lesson,
 * where the code was right and the runtime rewrote the request underneath it. Observed
 * there on 2026-09-19 across eleven paths, including six outside the proxy's matcher
 * and two 404s.
 */

afterEach(() => {
  vi.unstubAllEnvs();
});

const BASE = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'strict-transport-security': 'max-age=15552000',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};

function probeFor(path: string, kind: 'public' | 'admin', policy?: string): HeaderProbe {
  return {
    path,
    kind,
    status: 200,
    headers: { ...BASE, [CSP_HEADER.toLowerCase()]: policy ?? cspFor(kind) },
  };
}

/** A full, valid probe set — the thing every negative case below is a mutation of. */
function healthySet(): HeaderProbe[] {
  return [
    ...PUBLIC_PROBE_PATHS.map((p) => probeFor(p, 'public')),
    ...ADMIN_PROBE_PATHS.map((p) => probeFor(p, 'admin')),
  ];
}

describe('the policy itself', () => {
  /** ⭐ THE PRIZE. This one assertion is what the whole programme paid for. */
  it("⛔ the public style-src is 'self' with no escape hatch", () => {
    const style = directive(cspFor('public'), 'style-src');
    expect(style).toBe("'self'");
    expect(style).not.toContain('unsafe-inline');
  });

  /**
   * ⛔ BOTH DIRECTIONS, and the admin half is not a relaxation for convenience.
   * preview-document.ts puts an inline <style> into a srcdoc iframe that inherits the
   * admin policy, and says in its own comment that `style-src 'self'` "is about the
   * PUBLIC pages, which this is not one of". An admin policy copied from the public one
   * breaks the one screen whose job is showing me the published page — #141 again.
   */
  /**
   * ⛔ #245. Exactly ONE frame host on the public side — the YouTube player a reader
   * builds by pressing play — written here as a literal, so the test cannot agree with
   * a policy that grew a second host.
   */
  it('the public frame-src is youtube-nocookie and nothing else', () => {
    expect(directive(cspFor('public'), 'frame-src')).toBe('https://www.youtube-nocookie.com');
    // and the facade builds its frames on exactly that origin
    expect(playerUrl('dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1');
    expect(playerUrl('"><script>')).toBeNull();
  });

  it('⛔ the admin style-src allows it, because the preview iframe needs it', () => {
    expect(directive(cspFor('admin'), 'style-src')).toContain('unsafe-inline');
    expect(cspFor('admin')).not.toBe(cspFor('public'));
  });

  /**
   * ⭐ The control on both of the above: the policy must be a real one. "no
   * unsafe-inline" is trivially true of an empty string, and an empty policy header is
   * indistinguishable from a strict one by that test alone.
   */
  it('⛔ the control - both policies are real policies', () => {
    for (const kind of ['public', 'admin'] as const) {
      const policy = cspFor(kind);
      expect(directive(policy, 'default-src'), `${kind} has no default-src`).toBe("'self'");
      expect(directive(policy, 'object-src')).toBe("'none'");
      expect(policy.split(';').length).toBeGreaterThan(6);
    }
  });

  /**
   * ⛔ img-src comes from mediaHost(), NOT a literal. host.ts opens by saying the
   * hostname is read from the environment because "a constant here that disagreed with
   * it would reject every image" — and a CSP that disagreed with the sanitiser about
   * which host is allowed would block images in a browser while every test here passed.
   *
   * ⭐ So this changes the environment and requires the policy to follow. A hard-coded
   * `img.yoursite.example` passes an assertion that only checks the default.
   */
  it('⛔ img-src follows the media host rather than hard-coding it', () => {
    expect(directive(cspFor('public'), 'img-src')).toContain('https://img.yoursite.example');

    vi.stubEnv('MEDIA_R2_PUBLIC_HOST', 'pictures.example.test');
    const moved = directive(cspFor('public'), 'img-src') ?? '';
    expect(moved, 'the policy ignored the configured media host').toContain(
      'https://pictures.example.test',
    );
    expect(moved).not.toContain('img.yoursite.example');
  });

  /**
   * ⛔ A DELIBERATE TRIPWIRE, and it pins LITERAL values on purpose.
   *
   * My first version of this test was `expect(CSP_HEADER).toBe(CSP_REPORT_ONLY ? A : B)`
   * — which re-derives the expectation from the same flag the code uses, so it is a
   * tautology and cannot fail. Found by flipping CSP_REPORT_ONLY to false and watching
   * all sixteen tests pass. *Does the test's name describe what it actually asserts?*
   * It did; the assertion was simply worthless.
   *
   * ⚠️ So: enforcing is a DECISION, not a tidy-up. Flipping the flag turns this red,
   * which is the point — the console check on the admin's preview, the emoji panel's
   * dynamic import and Next's inline bootstrap scripts has to happen first, and a
   * policy enforced before anyone has seen what it blocks is a broken site found by a
   * reader.
   */
  it('⛔ ENFORCING, and going back to report-only trips this test too', () => {
    expect(CSP_REPORT_ONLY).toBe(false);
    expect(CSP_HEADER).toBe('Content-Security-Policy');
  });

  /**
   * ⛔ #330. Literals, both of them. The admin's own policy refused every image upload
   * for a month, because nothing asserted that the page which uploads may connect to
   * where it uploads to.
   */
  it("⛔ the admin may connect to R2's API; a reader's page connects only to itself", () => {
    expect(directive(cspFor('admin'), 'connect-src')).toBe("'self' https://*.r2.cloudflarestorage.com");
    expect(directive(cspFor('public'), 'connect-src')).toBe("'self'");
  });

  /** ⭐ And the wildcard covers the url the upload actually PUTs to, not one I typed. */
  it('the wildcard matches the endpoint the presign builds', () => {
    const host = new URL(endpoint(mediaConfig({ R2_ACCOUNT_ID: '0123abcd', MEDIA_R2_ACCESS_KEY_ID: 'k', MEDIA_R2_SECRET_ACCESS_KEY: 's', MEDIA_R2_BUCKET: 'b', MEDIA_R2_PUBLIC_HOST: 'img.example' }))).host;
    expect(host).toBe('0123abcd.r2.cloudflarestorage.com');
    expect(host.endsWith('.r2.cloudflarestorage.com')).toBe(true);
  });

  /** ⛔ BASE is written out above, so a header dropped or changed in csp.ts is seen here. */
  it.each(['public', 'admin'] as const)('%s: exactly the headers written down here, and the policy', (kind) => {
    const sent = Object.fromEntries(securityHeaders(kind).map((h) => [h.key.toLowerCase(), h.value]));
    expect(sent).toEqual({ ...BASE, [CSP_HEADER.toLowerCase()]: cspFor(kind) });
  });

  it.each(['public', 'admin'] as const)('⛔ %s: inline event handlers are refused (#378)', (kind) => {
    expect(directive(cspFor(kind), 'script-src-attr')).toBe("'none'");
  });

  /** ⚠️ MiO is on the same domain. A browser would hold it to a promise only the blog made. */
  it('⛔ HSTS is for this host alone', () => {
    expect(BASE['strict-transport-security']).not.toMatch(/includeSubDomains|preload/i);
  });
});

describe('directive() reads one directive and not its neighbours', () => {
  const policy = "default-src 'self'; img-src 'self' https://x.test; style-src 'self'";

  it('finds each one exactly', () => {
    expect(directive(policy, 'img-src')).toBe("'self' https://x.test");
    expect(directive(policy, 'style-src')).toBe("'self'");
  });

  /** ⛔ A suffix must not match. `-src` inside `img-src` is the obvious trap. */
  it('⛔ does not match a suffix of another directive', () => {
    expect(directive(policy, 'src')).toBeNull();
    expect(directive(policy, 'font-src')).toBeNull();
  });
});

describe('the check over a set of probes', () => {
  it('⛔ the control - a correct set passes', () => {
    const verdict = checkSecurityHeaders(healthySet());
    expect(verdict.findings, JSON.stringify(verdict.findings)).toEqual([]);
    expect(verdict.ok).toBe(true);
    expect(verdict.passed.length).toBe(MINIMUM_PROBES);
  });

  it('⛔ a public page that allows unsafe-inline fails', () => {
    const probes = healthySet();
    // ⚠️ Only style-src changes: the whole admin policy would also fail connect-src (#330).
    probes[0] = probeFor('/', 'public', cspFor('public').replace("style-src 'self'", "style-src 'self' 'unsafe-inline'"));
    const verdict = checkSecurityHeaders(probes);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings[0]!.detail).toContain('unsafe-inline');
  });

  /** ⛔ The other direction: an admin page locked down breaks the preview. */
  it('⛔ an admin page that forbids unsafe-inline fails too', () => {
    const probes = healthySet();
    const last = probes.length - 1;
    probes[last] = probeFor(probes[last]!.path, 'admin', cspFor('admin').replace("style-src 'self' 'unsafe-inline'", "style-src 'self'"));
    const verdict = checkSecurityHeaders(probes);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings[0]!.detail).toContain('preview');
  });

  /** ⛔ #330. Both directions: the admin must reach R2, a reader's page must not. */
  it('⛔ an admin page that cannot connect to R2 fails — no image could be uploaded', () => {
    const probes = healthySet();
    const last = probes.length - 1;
    probes[last] = probeFor(probes[last]!.path, 'admin', cspFor('admin').replace(" https://*.r2.cloudflarestorage.com", ''));
    const verdict = checkSecurityHeaders(probes);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings[0]!.detail).toContain('no image can be uploaded');
  });

  it('⛔ a public page that can connect to R2 fails', () => {
    const probes = healthySet();
    probes[0] = probeFor('/', 'public', cspFor('public').replace("connect-src 'self'", "connect-src 'self' https://*.r2.cloudflarestorage.com"));
    const verdict = checkSecurityHeaders(probes);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings[0]!.detail).toContain("public connect-src is not 'self' alone");
  });

  it('a path with no policy at all fails', () => {
    const probes = healthySet();
    probes[1] = { ...probes[1]!, headers: { ...BASE } };
    const verdict = checkSecurityHeaders(probes);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings[0]!.detail).toContain('no ');
  });

  it('⛔ a page without script-src-attr fails', () => {
    const probes = healthySet();
    probes[0] = probeFor('/', 'public', cspFor('public').replace("; script-src-attr 'none'", ''));
    expect(checkSecurityHeaders(probes).findings[0]!.detail).toContain('script-src-attr');
  });

  it('⛔ a base header with the wrong value fails, not only a missing one', () => {
    const probes = healthySet();
    probes[0] = { ...probes[0]!, headers: { ...probes[0]!.headers, 'strict-transport-security': 'max-age=0' } };
    expect(checkSecurityHeaders(probes).findings[0]!.detail).toBe('strict-transport-security is max-age=0');
  });

  it('a missing base header fails', () => {
    const probes = healthySet();
    const headers = { ...probes[0]!.headers };
    delete headers['referrer-policy'];
    probes[0] = { ...probes[0]!, headers };
    const verdict = checkSecurityHeaders(probes);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings[0]!.detail).toContain('referrer-policy');
  });

  /**
   * ⛔ THE SCAN'S OWN CONTROL. A short probe list makes every assertion vacuously true,
   * and "nothing was wrong" then means "nothing was checked". This is the assertion
   * that stops a renamed route or a server that never started from reading as a pass.
   */
  it('⛔ too few probes is a broken scan, not a pass', () => {
    const verdict = checkSecurityHeaders([probeFor('/', 'public')]);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings[0]!.detail).toContain('scan is broken');
  });

  /**
   * ⛔ THE COVERAGE CONTROL, which holds the decision this whole issue turned on. The
   * policy is in next.config.ts rather than src/proxy.ts because the proxy's matcher is
   * a list that fails OPEN. A probe set made only of paths inside that matcher would
   * pass identically either way, and would prove nothing about the choice.
   */
  it('⛔ a probe set entirely inside the proxy matcher proves nothing', () => {
    const inside = ['/', '/posts/a', '/posts/b', '/post.css'];
    const probes = [
      ...inside.map((p) => probeFor(p, 'public')),
      ...inside.map((p) => probeFor(`${p}-x`, 'public')),
      ...ADMIN_PROBE_PATHS.map((p) => probeFor(p, 'admin')),
    ];
    expect(probes.length).toBeGreaterThanOrEqual(MINIMUM_PROBES);

    const verdict = checkSecurityHeaders(probes);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings[0]!.detail).toContain('outside the proxy matcher');
  });

  /**
   * ⚠️ And the paths that make that control meaningful must really be outside the
   * matcher. This reads `config.matcher` from src/proxy.ts rather than a copy of it —
   * a second list of the same fact is the thing that drifts, and the day somebody adds
   * `/rss.xml` to the proxy this test should notice rather than keep agreeing with an
   * out-of-date copy.
   *
   * ⭐ Typed as string[] deliberately. With the literal union, TypeScript proved the
   * comparisons statically impossible and reported them as unintentional — which was
   * TS doing the assertion better than the test, but it left dead branches at runtime.
   */
  it('the probe list really does reach outside the proxy matcher', () => {
    const matcher: string[] = [...config.matcher];
    // ⛔ The control: the matcher has to have been read at all.
    expect(matcher.length, 'src/proxy.ts exports no matcher').toBeGreaterThan(3);

    const insideMatcher = (path: string) =>
      matcher.some((pattern) => {
        const prefix = pattern.replace(/\/:path\*$/, '/');
        return pattern.includes(':path*') ? path.startsWith(prefix) : path === pattern;
      });

    // ⭐ Both directions: the matcher predicate has to be able to say YES, or
    // "everything is outside it" is true of a predicate that always says no.
    expect(insideMatcher('/'), 'the predicate cannot recognise a listed path').toBe(true);
    expect(insideMatcher('/posts/anything')).toBe(true);

    for (const path of OUTSIDE_PROXY_MATCHER as readonly string[]) {
      expect(insideMatcher(path), `${path} is inside the proxy matcher after all`).toBe(false);
    }
  });
});

/**
 * ⭐ #299. React's development build uses eval(), so `next dev` needs 'unsafe-eval' or
 * every local page carries an error bubble. Production must never have it.
 *
 * ⛔ The expectations are LITERALS, not cspFor(...) — a test that derives its answer
 * from the thing under test cannot fail (2026-09-19).
 */
describe("⛔ 'unsafe-eval' is next dev's and nobody else's", () => {
  const PROD_SCRIPT = "'self' 'unsafe-inline'";
  const DEV_SCRIPT = "'self' 'unsafe-inline' 'unsafe-eval'";

  async function scriptSrcByRoute(phase: string): Promise<string[]> {
    const routes = await headersFor(phase)();
    expect(routes.length, 'no header routes at all - the reading would be empty').toBe(3);
    return routes.map((route) => {
      const csp = route.headers.find((h) => h.key === CSP_HEADER);
      expect(csp, `${route.source} carries no CSP`).toBeDefined();
      return directive(csp!.value, 'script-src') ?? '(none)';
    });
  }

  it.each([PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER])('%s: every route, no unsafe-eval', async (phase) => {
    expect(await scriptSrcByRoute(phase)).toEqual([PROD_SCRIPT, PROD_SCRIPT, PROD_SCRIPT]);
  });

  // The control: the dev phase really does differ, so the line above is not passing
  // because nothing anywhere ever adds it.
  it('next dev: every route has it', async () => {
    expect(await scriptSrcByRoute(PHASE_DEVELOPMENT_SERVER)).toEqual([DEV_SCRIPT, DEV_SCRIPT, DEV_SCRIPT]);
  });

  it('and nothing else changes between the two', async () => {
    const strip = (v: string) => v.replace(" 'unsafe-eval'", '');
    const dev = await headersFor(PHASE_DEVELOPMENT_SERVER)();
    const prod = await headersFor(PHASE_PRODUCTION_SERVER)();
    expect(JSON.stringify(dev, (_k, v) => (typeof v === 'string' ? strip(v) : v))).toBe(JSON.stringify(prod));
  });

  /**
   * ⭐ And the guard that reads the RUNNING container refuses it — the assertion on the
   * result, where the phase check above is the declaration. Only script-src differs from
   * the healthy probe, so nothing else can be what fails it.
   */
  it('⛔ guard 3 fails a live response that carries it', () => {
    const probes = healthySet();
    const victim = probes.find((p) => p.path === '/')!;
    victim.headers[CSP_HEADER.toLowerCase()] = cspFor('public', { dev: true });

    const verdict = checkSecurityHeaders(probes);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings).toHaveLength(1);
    expect(verdict.findings[0]!.path).toBe('/');
    expect(verdict.findings[0]!.detail).toContain('unsafe-eval');
  });

  it('the control: the same healthy set without it passes', () => {
    expect(checkSecurityHeaders(healthySet()).ok).toBe(true);
  });
});
