import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';
import { securityHeaders } from './src/lib/csp';

/**
 * ⭐ The extensions Next treats as routes. A file whose extension is not in
 * this list is not a route at all - it is never registered and never bundled.
 *
 * ⛔ This is how the dev-only sign-in route (#101) stays out of production. The
 * gate is the PHASE, not NODE_ENV: `next build` is never
 * PHASE_DEVELOPMENT_SERVER, whatever the environment says, so a mis-set
 * variable in the container cannot conjure the route into existence. A runtime
 * `if (production) return 404` would have shipped the code that mints an admin
 * session and left one env var standing in front of it.
 */
export const BASE_PAGE_EXTENSIONS = ['tsx', 'ts', 'jsx', 'js'];
export const DEV_ONLY_PAGE_EXTENSION = 'dev.ts';

const baseConfig: NextConfig = {
  // Emits .next/standalone with a minimal server.js and only the node_modules
  // actually traced. Keeps the runtime image small and lets the final Docker
  // stage avoid installing dependencies at all.
  //
  // ⛔ Not to be confused with output: 'export', which ADR-0001 forbids -
  // 'standalone' still renders at request time.
  output: 'standalone',
  // Don't advertise the framework and version to every visitor.
  poweredByHeader: false,

  // We make our own image variants with sharp at publish time, so Next's
  // optimiser stays off the request path entirely. See ADR-0001.
  images: { unoptimized: true },

  /**
   * ⭐ #118. satori stays a real package rather than being bundled into the server
   * chunks — measured: without this it was absent from .next/standalone/node_modules.
   * It loads harfbuzzjs at runtime, which finds its .wasm by path, and the in-container
   * card check (`/app/card-check.cjs`) requires it from node_modules like sharp.
   */
  serverExternalPackages: ['satori'],

  experimental: {
    // ⭐ #348. The 404 for a url no route matches: src/app/global-not-found.tsx.
    globalNotFound: true,
    // ⭐ CSRF for Server Actions. Every mutating action ALSO calls
    // assertSameOriginHeaders() explicitly - see src/lib/assertSameOrigin.ts.
    // This key is good framework behaviour; the explicit call is testable
    // behaviour, and a key silently dropped in a refactor fails nothing.
    serverActions: {
      /**
       * ⛔ #406. ABOVE the 2 MB of LIMITS.bytes, because a document travels as an escaped
       * string and grows on the way. Next's own default is 1 MB, and it refuses before any of
       * my code runs: a long post opened, and never saved. Mine is the limit with words.
       */
      bodySizeLimit: '5mb',
      allowedOrigins: [process.env.BLOG_DOMAIN ?? 'localhost:3000'],
    },
  },
};

/**
 * ⭐ #225. The security headers, and HERE rather than in src/proxy.ts on purpose.
 *
 * ⛔ The proxy's matcher is a LIST, and its own comment warns that "a matcher change
 * or a moved Server Action silently removes proxy coverage". A CSP there would fail
 * OPEN for /rss.xml, /sitemap.xml, /palette.css, /api/*, /icon.svg and every 404 —
 * the same polarity mistake as an allowlist in paths-ignore. A catch-all source here
 * fails CLOSED: a path nobody thought about still gets a policy.
 *
 * ⚠️ TWO NON-OVERLAPPING SOURCES, not two overlapping ones. The admin needs a looser
 * style-src than the public pages (preview-document.ts explains why), and relying on
 * which of two matching entries Next lets win would be a rule I am hoping about. The
 * negative lookahead means exactly one of them ever matches a given path.
 *
 * ⭐ #299. A function of the PHASE, like pageExtensions below: `next dev` adds
 * 'unsafe-eval' for React's development build and nothing else does.
 */
export function headersFor(phase: string): NonNullable<NextConfig['headers']> {
  const options = { dev: phase === PHASE_DEVELOPMENT_SERVER };
  return async () => [
    { source: '/admin/:path*', headers: securityHeaders('admin', options) },
    { source: '/api/admin/:path*', headers: securityHeaders('admin', options) },
    { source: '/((?!admin|api/admin).*)', headers: securityHeaders('public', options) },
  ];
}

export default function nextConfig(phase: string): NextConfig {
  const pageExtensions =
    phase === PHASE_DEVELOPMENT_SERVER
      ? [...BASE_PAGE_EXTENSIONS, DEV_ONLY_PAGE_EXTENSION]
      : [...BASE_PAGE_EXTENSIONS];

  return { ...baseConfig, pageExtensions, headers: headersFor(phase) };
}
