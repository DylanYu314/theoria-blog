/**
 * CSRF, asserted rather than assumed. Next's serverActions.allowedOrigins is
 * good, but framework behaviour is not testable behaviour - every mutating
 * handler calls this explicitly.
 */
export function assertSameOrigin(request: Request, expectedOrigin: string): void {
  assertSameOriginHeaders(request.headers, expectedOrigin);
}

/**
 * The same check for a Server Action, which has no Request object - only
 * `headers()`.
 *
 * ⭐ Next's `serverActions.allowedOrigins` already does this. It is configured
 * too, in next.config.ts. This exists because framework behaviour is not
 * testable behaviour: a config key can be dropped in a refactor and nothing
 * fails, whereas deleting this call fails a test.
 */
export function assertSameOriginHeaders(headers: Headers, expectedOrigin: string): void {
  const origin = headers.get('origin');
  if (origin && origin !== expectedOrigin) {
    throw new Error(`cross-origin request from ${origin}, expected ${expectedOrigin}`);
  }
  const site = headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') {
    throw new Error(`cross-site request (Sec-Fetch-Site: ${site}), expected one from ${expectedOrigin}`);
  }
}

/**
 * ⭐ #314. What a refused caller is told: which origin it came from and which was wanted.
 *
 * ⛔ Every caller used to catch the error above and answer a bare "bad request", so a build
 * served on another port refused every save and would not say why. Neither value is a
 * secret: one is the page I am on, the other is this site's own address.
 */
export function refusedOrigin(error: unknown): string {
  return error instanceof Error ? `bad request: ${error.message}` : 'bad request';
}
