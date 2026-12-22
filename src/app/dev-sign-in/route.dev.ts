import { SITE } from '@/site';
import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { adminUser } from '@/db/schema';
import { createSession, sessionCookieOptions, SESSION_COOKIE } from '@/auth/session';

export const dynamic = 'force-dynamic';

/**
 * ⭐ The way in, for development only (#101).
 *
 * `seed:dev` mints a session and used to print the raw cookie value. The only
 * documented way to use it was curl - and the Phase 2 acceptance test requires
 * a browser, because an HTTP-driven run does not count. So the documented route
 * did not reach the test the project depends on. Hand-copying a 43-character
 * token into dev tools is not a way in either: I got it wrong twice, once by
 * dropping an underscore from `__Host-` and once by reading the trailing `I` as
 * an `l`.
 *
 * ⛔ WHY THIS FILE IS NAMED .dev.ts. `next.config.ts` only puts `dev.ts` in
 * pageExtensions under PHASE_DEVELOPMENT_SERVER, so under `next build` this is
 * not a route: not registered, not bundled, nothing to probe. The gate is which
 * command is running, not an environment variable - so a mis-set NODE_ENV in
 * the container cannot bring it back. `tests/dev-routes.test.ts` and
 * `npm run guard:dev-routes` assert that against the built manifest rather than
 * against this comment.
 *
 * ⚠️ The cookie is Secure because the `__Host-` prefix requires it, and I am
 * not renaming the cookie in development just to avoid that - a dev build that
 * exercises a different cookie name is a dev build that proves less. Browsers
 * treat http://localhost as a trustworthy origin, so this works in Chrome and
 * Firefox. Safari does not, and there is no fix here short of running HTTPS
 * locally.
 *
 * ⚠️ No origin check, deliberately: any page could link a browser here and sign
 * it in. That is a real hole and it is why this must never exist in production.
 * It is also why the refusal is structural rather than a runtime `if`.
 */
export function GET(request: Request) {
  const database = db();

  // The seeder does this too, so the route works against a database that was
  // migrated but never seeded.
  database.insert(adminUser).values({ id: 1, displayName: SITE.author }).onConflictDoNothing().run();

  const session = createSession(database, 'full');
  const response = NextResponse.redirect(new URL('/admin/posts', request.url));
  response.cookies.set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
  return response;
}
