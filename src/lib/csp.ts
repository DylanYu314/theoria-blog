/**
 * ⚠️ A RELATIVE import, and the only one in src/. next.config.ts is loaded outside
 * the TypeScript path mapping, so `@/media/host` fails there with "Cannot find
 * module" — measured, it broke the build. The alternative was reading
 * MEDIA_R2_PUBLIC_HOST in next.config.ts with its own copy of the fallback, and two
 * copies of the media host is the exact disagreement host.ts opens by warning about.
 */
import { mediaHost } from '../media/host';

/**
 * ⭐ #225. The Content-Security-Policy this codebase has been designed around and
 * has never actually sent.
 *
 * ⛔ Fourteen files name `style-src 'self'` as the constraint they are honouring —
 * `inline-style.ts`, `sanitize.ts`, `palette.ts`, `katex.ts`, `shiki.ts` and the
 * rest — and ADR-0003 exists entirely so that any colour is possible WITHOUT giving
 * it up. Measured 2026-09-19: no CSP header on the edge, on the origin, or on a post
 * page, and nothing in next.config.ts, src/proxy.ts or the server's Caddyfile setting one.
 * An architectural programme, carefully executed, for a header that was never sent.
 *
 * ⛔ NOT IN THE PROXY, and that is a deliberate reversal of my first plan. The
 * proxy's matcher is a LIST — `['/', '/post.css', '/posts/:path*', '/admin/:path*',
 * '/api/admin/:path*']` — and its own comment warns that "a matcher change or a moved
 * Server Action silently removes proxy coverage". A security header there fails OPEN
 * for `/rss.xml`, `/sitemap.xml`, `/palette.css`, `/api/*`, `/icon.svg` and every 404.
 * That is the same polarity mistake as an allowlist in `paths-ignore`. next.config.ts
 * `headers()` with a catch-all source fails CLOSED instead: a path nobody thought
 * about still gets a policy.
 */

/**
 * ⭐ ENFORCING since 2026-09-19 (#235). It shipped report-only first, on purpose.
 *
 * A policy enforced before anybody has seen what it blocks is a broken site found by a
 * reader — so #225 sent the same policy and only reported violations, and the evidence
 * was gathered before this moved:
 *
 * - I opened the admin with the console up: typed in the editor, opened "View as
 *   published", opened the emoji and maths panels. No violations.
 * - ⭐ And the PUBLIC pages were COUNTED rather than glanced at, because a console
 *   reports what happened to fire while counting the document covers all of it: zero
 *   inline `style=` attributes and zero `<style>` elements on every published page and
 *   on the home page. Which is the publish-time-classes architecture working exactly as
 *   designed — there was nothing for `style-src 'self'` to block.
 *
 * ⚠️ This flag is a TRIPWIRE IN BOTH DIRECTIONS. The test pins these literal values, so
 * a revert to report-only trips it as surely as the original flip did. A tripwire that
 * only fires one way is half a tripwire.
 */
export const CSP_REPORT_ONLY = false;

export const CSP_HEADER = CSP_REPORT_ONLY
  ? 'Content-Security-Policy-Report-Only'
  : 'Content-Security-Policy';

/**
 * ⛔ `script-src` carries `'unsafe-inline'` and that is a MEASURED compromise, not an
 * oversight.
 *
 * Next's App Router puts the RSC flight payload in inline `<script>` tags on every
 * page. The clean answer is a per-response nonce — and a nonce cannot coexist with
 * this blog's edge design: the public pages are cached by Cloudflare for an hour
 * (`s-maxage=3600`), so every visitor inside that hour would be served the same
 * nonce, which is a nonce in name only.
 *
 * ⭐ So the prize the codebase actually paid for is `style-src 'self'`, and that is
 * what this delivers with no escape hatch. Scripts are a separate, unfinished
 * argument and pretending otherwise would ship a policy that has to be relaxed the
 * first time anybody looks at it.
 */
/**
 * ⭐ #299. `dev` is true only under `next dev`, and it adds exactly one thing:
 * `'unsafe-eval'` in script-src. React's DEVELOPMENT build uses eval() to rebuild
 * call stacks, so without it every local page carried an error bubble — the policy
 * working, in the one place it protects nothing. Next's own CSP guide says the same:
 * required in development, never in production.
 *
 * ⛔ Decided by the PHASE in next.config.ts, never by NODE_ENV here — the same gate
 * that keeps /dev-sign-in out of a build. And guard 3's header check refuses
 * `unsafe-eval` on every probe of the RUNNING container, so the production half is
 * asserted on a real response, not on this argument.
 */
export interface CspOptions {
  dev?: boolean;
}

/**
 * ⭐ #330. Where the browser PUTs an image: R2's S3 API, `https://<account>.r2.cloudflarestorage.com`
 * (`endpoint()` in src/media/r2.ts). The ADMIN's connect-src only.
 *
 * ⛔ Without it the admin's own policy refused every upload before a byte left the
 * browser — and the editor blamed CORS. Every upload that had ever worked predated the
 * CSP enforcing (#236), whose evidence was gathered without inserting an image.
 *
 * ⚠️ A wildcard, not the account: these headers are built into the image, and the
 * account id is a runtime variable in .env.prod. What it widens is small — a script
 * running in the admin could already navigate anywhere with what it read.
 */
export const R2_API_SOURCE = 'https://*.r2.cloudflarestorage.com';

function directives(kind: 'public' | 'admin', { dev = false }: CspOptions = {}): string[] {
  /**
   * ⛔ From mediaHost(), never a literal. host.ts opens by saying the bucket's public
   * hostname is read from the environment because "a constant here that disagreed
   * with it would reject every image" — and a CSP that disagreed with the sanitiser
   * about which host is allowed would block images in the browser while every test
   * in the repo passed.
   */
  const media = `https://${mediaHost()}`;

  const shared = [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    `img-src 'self' ${media}`,
    "font-src 'self'",
    kind === 'admin' ? `connect-src 'self' ${R2_API_SOURCE}` : "connect-src 'self'",
    // ⚠️ See the note above: the inline scripts are Next's, and a nonce cannot
    // survive an hour of edge caching.
    dev ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'" : "script-src 'self' 'unsafe-inline'",
    /**
     * ⭐ #378. What I get instead of a nonce. Next needs inline <script> ELEMENTS and nothing
     * here needs `onclick=` or `onerror=` ATTRIBUTES, which is the shape something takes
     * when it slips past a sanitiser. This refuses those, and the edge cache does not mind.
     */
    "script-src-attr 'none'",
  ];

  if (kind === 'public') {
    return [
      ...shared,
      // ⭐ THE PRIZE. No 'unsafe-inline'. This is what publish-time classes bought.
      "style-src 'self'",
      // Nothing embeds a reader's page.
      "frame-ancestors 'none'",
      /**
       * ⭐ #245. The one frame a reader can ask for: the YouTube player, built only
       * when they press play (src/app/(public)/YouTubeFacade.tsx). Nothing else.
       */
      "frame-src https://www.youtube-nocookie.com",
    ];
  }

  /**
   * ⚠️ The admin is deliberately looser, and preview-document.ts said so before this
   * file existed: the "View as published" iframe is a srcdoc frame carrying an inline
   * <style>, it inherits the ADMIN policy, and `style-src 'self'` "is about the PUBLIC
   * pages, which this is not one of".
   *
   * ⛔ An admin policy copied from the public one would break the one screen whose
   * whole job is showing me the published page — which is #141, again.
   */
  return [
    ...shared,
    "style-src 'self' 'unsafe-inline'",
    "frame-ancestors 'none'",
    // The preview iframe is same-origin srcdoc.
    "frame-src 'self'",
  ];
}

export function cspFor(kind: 'public' | 'admin', options: CspOptions = {}): string {
  return directives(kind, options).join('; ');
}

/**
 * The headers every response gets, whichever policy applies.
 *
 * ⭐ #378 added the last four, which §2.7 had listed from the start.
 *
 * ⚠️ HSTS is for this host only. No `includeSubDomains` and no `preload`: the rest of the
 * domain is shared with MiO, and a browser remembers this for six months after I stop.
 *
 * ⚠️ Permissions-Policy names only what nothing here uses. Autoplay, fullscreen, the
 * clipboard and sharing are left out on purpose: the video player, the copy button and
 * the share button need them.
 */
export const BASE_SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ['X-Content-Type-Options', 'nosniff'],
  ['Referrer-Policy', 'strict-origin-when-cross-origin'],
  ['X-Frame-Options', 'DENY'],
  ['Strict-Transport-Security', 'max-age=15552000'],
  ['Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'],
  ['Cross-Origin-Opener-Policy', 'same-origin'],
  ['Cross-Origin-Resource-Policy', 'same-origin'],
];

export function securityHeaders(
  kind: 'public' | 'admin',
  options: CspOptions = {},
): Array<{ key: string; value: string }> {
  return [
    ...BASE_SECURITY_HEADERS.map(([key, value]) => ({ key, value })),
    { key: CSP_HEADER, value: cspFor(kind, options) },
  ];
}
