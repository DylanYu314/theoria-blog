import { CSP_HEADER, R2_API_SOURCE, cspFor } from '@/lib/csp';
import { mediaHost } from '@/media/host';

/**
 * ⭐ #225. The security-header check, against a RUNNING container.
 *
 * ⛔ Not one of the plan's four numbered guards — Part 9 defines guards 1 to 4 and
 * guard 3 is Phase 3's privacy policy. This is a check in the same shape and the same
 * place, because a header is a property of a RESPONSE: a `next.config.ts` entry proves
 * nothing about what the container actually sends, and *assert on the result, not the
 * instruction* is the rule that catches that.
 *
 * ⚠️ The whole reason the policy lives in next.config.ts rather than src/proxy.ts is
 * coverage, so the probe list deliberately includes paths OUTSIDE the proxy's matcher.
 * A probe set of `/` and `/posts/x` alone would pass identically with the policy in the
 * proxy and would prove nothing about the choice that was made.
 */

export interface HeaderProbe {
  path: string;
  kind: 'public' | 'admin';
  status: number;
  /** Header names lower-cased, as fetch reports them. */
  headers: Record<string, string>;
}

export interface Finding {
  path: string;
  detail: string;
}

export interface Verdict {
  ok: boolean;
  passed: string[];
  findings: Finding[];
}

/**
 * ⛔ THESE ARE THE POINT. Every one of them is outside
 * `['/', '/post.css', '/posts/:path*', '/admin/:path*', '/api/admin/:path*']`, so each
 * would have had NO policy at all had this gone in the proxy.
 */
export const OUTSIDE_PROXY_MATCHER = [
  '/rss.xml',
  '/sitemap.xml',
  '/palette.css',
  '/robots.txt',
  '/icon.svg',
  '/api/health',
] as const;

export const PUBLIC_PROBE_PATHS = [
  '/',
  ...OUTSIDE_PROXY_MATCHER,
  // ⚠️ A 404 too. An error page is still a page, and Next renders it.
  '/no-such-page-uxvnq',
] as const;

/**
 * ⚠️ `/admin/posts` answers 404 to an anonymous request BY DESIGN (#139), and the
 * proxy synthesises that 404 itself. Measured: `next.config.ts` headers still apply to
 * it, which is worth pinning — a short-circuited response is exactly where a header
 * would plausibly be lost.
 */
export const ADMIN_PROBE_PATHS = ['/admin/sign-in', '/admin/posts', '/api/admin/posts'] as const;

/** ⭐ The control: fewer probes than this and the scan is broken, not the app. */
export const MINIMUM_PROBES = PUBLIC_PROBE_PATHS.length + ADMIN_PROBE_PATHS.length;

/** One directive out of a policy string, or null if it is not there. */
export function directive(policy: string, name: string): string | null {
  for (const part of policy.split(';')) {
    const trimmed = part.trim();
    if (trimmed === name || trimmed.startsWith(`${name} `)) {
      return trimmed.slice(name.length).trim();
    }
  }
  return null;
}

/** ⛔ Written out, not read from csp.ts: a value that was wrong there would be wrong here too. */
export const REQUIRED_BASE_HEADERS: Readonly<Record<string, string>> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'strict-transport-security': 'max-age=15552000',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};

export function checkSecurityHeaders(probes: HeaderProbe[]): Verdict {
  const passed: string[] = [];
  const findings: Finding[] = [];
  const header = CSP_HEADER.toLowerCase();

  /**
   * ⛔ THE SCAN'S OWN CONTROL, first. A probe list that came back short — a renamed
   * route, a server that never started — makes every assertion below vacuously true,
   * and "no policy was wrong" is indistinguishable from "no policy was checked".
   */
  if (probes.length < MINIMUM_PROBES) {
    findings.push({
      path: '(the scan)',
      detail:
        `only ${probes.length} paths probed, expected at least ${MINIMUM_PROBES}. ` +
        'The scan is broken, not the app.',
    });
    return { ok: false, passed, findings };
  }

  /**
   * ⛔ And the coverage control, which is the claim next.config.ts is making. If none
   * of the probes is outside the proxy's matcher, this check cannot tell the two
   * placements apart.
   */
  const covered = probes.filter((p) =>
    (OUTSIDE_PROXY_MATCHER as readonly string[]).includes(p.path),
  );
  if (covered.length === 0) {
    findings.push({
      path: '(the scan)',
      detail:
        'no probe is outside the proxy matcher, so this proves nothing about where ' +
        'the policy lives — which is the decision it exists to hold.',
    });
    return { ok: false, passed, findings };
  }

  const media = `https://${mediaHost()}`;

  for (const probe of probes) {
    const policy = probe.headers[header];

    if (!policy || policy.trim() === '') {
      findings.push({ path: probe.path, detail: `no ${CSP_HEADER} header at all` });
      continue;
    }

    // ⭐ The policy must be a real one, not a stray word that happens to be set.
    if (directive(policy, 'default-src') !== "'self'") {
      findings.push({ path: probe.path, detail: `default-src is not 'self': ${policy}` });
      continue;
    }
    if (directive(policy, 'object-src') !== "'none'") {
      findings.push({ path: probe.path, detail: "object-src is not 'none'" });
      continue;
    }

    /**
     * ⛔ #299. `next dev` adds 'unsafe-eval' for React's development build, and this
     * guard runs against the BUILT container — so it must never be here. Asserted on
     * the response rather than on the phase check in next.config.ts, which is the
     * declaration.
     */
    if ((directive(policy, 'script-src') ?? '').includes('unsafe-eval')) {
      findings.push({ path: probe.path, detail: `script-src allows unsafe-eval, which only next dev may: ${policy}` });
      continue;
    }

    // ⭐ #378. `onerror=` and friends, refused by the browser whatever a sanitiser let through.
    if (directive(policy, 'script-src-attr') !== "'none'") {
      findings.push({ path: probe.path, detail: `script-src-attr is not 'none': ${policy}` });
      continue;
    }

    const img = directive(policy, 'img-src') ?? '';
    if (!img.includes(media)) {
      findings.push({
        path: probe.path,
        detail: `img-src does not allow the media host ${media}: ${img}`,
      });
      continue;
    }

    /**
     * ⛔ #330. BOTH DIRECTIONS. The admin must be able to PUT to R2 — without it every
     * image upload is refused by the page itself — and a reader's page must not.
     */
    const connect = (directive(policy, 'connect-src') ?? '').split(/\s+/);
    if (probe.kind === 'admin' && !connect.includes(R2_API_SOURCE)) {
      findings.push({ path: probe.path, detail: `admin connect-src does not allow ${R2_API_SOURCE}, so no image can be uploaded: ${connect.join(' ')}` });
      continue;
    }
    if (probe.kind === 'public' && connect.join(' ') !== "'self'") {
      findings.push({ path: probe.path, detail: `public connect-src is not 'self' alone: ${connect.join(' ')}` });
      continue;
    }

    const style = directive(policy, 'style-src');
    if (style === null) {
      findings.push({ path: probe.path, detail: 'no style-src directive' });
      continue;
    }

    if (probe.kind === 'public') {
      /**
       * ⛔ THE PRIZE, and the only assertion here that fourteen source files paid for.
       * `style-src 'self'` with no escape hatch is what publish-time classes bought.
       */
      if (style.includes('unsafe-inline')) {
        findings.push({
          path: probe.path,
          detail: `public style-src allows unsafe-inline, which is the whole thing ADR-0003 avoided: ${style}`,
        });
        continue;
      }
    } else {
      /**
       * ⚠️ BOTH DIRECTIONS. The admin MUST allow it: preview-document.ts puts an
       * inline <style> in a srcdoc iframe that inherits this policy, and an admin
       * policy copied from the public one would break the one screen whose job is
       * showing me the published page. A check that only ever forbade unsafe-inline
       * would call that breakage a pass.
       */
      if (!style.includes('unsafe-inline')) {
        findings.push({
          path: probe.path,
          detail: `admin style-src forbids unsafe-inline, which breaks the preview iframe: ${style}`,
        });
        continue;
      }
    }

    const wrong = Object.entries(REQUIRED_BASE_HEADERS).filter(([name, value]) => probe.headers[name] !== value);
    if (wrong.length > 0) {
      findings.push({ path: probe.path, detail: wrong.map(([name]) => `${name} is ${probe.headers[name] ?? 'missing'}`).join('; ') });
      continue;
    }

    passed.push(`${probe.kind.padEnd(6)} ${probe.path}`);
  }

  return { ok: findings.length === 0, passed, findings };
}

/** What the policy SHOULD be, for the CLI to print beside what it found. */
export function expected(kind: 'public' | 'admin'): string {
  return cspFor(kind);
}
