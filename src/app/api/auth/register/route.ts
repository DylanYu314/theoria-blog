import { SITE } from '@/site';
import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { assertSameOrigin, refusedOrigin } from '@/lib/assertSameOrigin';
import { checkRateLimit, tooManyRequests } from '@/lib/rate-limit';
import {
  finishRegistration,
  origin as expectedOrigin,
  registrationIsOpen,
  startRegistration,
} from '@/auth/webauthn';
import { createSession, sessionCookieOptions, SESSION_COOKIE } from '@/auth/session';

export const dynamic = 'force-dynamic';

/**
 * Enrolment. Lock 2 of 4 on "only one user ever": reachable only while zero
 * credentials exist AND a one-shot enrolment token matches.
 *
 * ⛔ 404, not 403, once it is closed - there is no reason to confirm the route
 * exists to someone probing for it.
 */
function enrolmentTokenMatches(request: Request): boolean {
  const expected = process.env.BLOG_ENROLMENT_TOKEN;
  if (!expected) return false;
  return request.headers.get('x-enrolment-token') === expected;
}

export async function POST(request: Request) {
  /**
   * ⛔ Before anything else, including the origin check. A caller sending
   * thousands of requests should cost this process a map lookup, not a JSON
   * parse and an argon2 verification.
   */
  const limit = checkRateLimit('auth', request.headers, '/api/auth/register');
  if (!limit.allowed) return tooManyRequests(limit.retryAfter);

  try {
    assertSameOrigin(request, expectedOrigin());
  } catch (error) {
    return NextResponse.json({ error: refusedOrigin(error) }, { status: 400 });
  }

  const database = db();

  if (!registrationIsOpen(database) || !enrolmentTokenMatches(request)) {
    return NextResponse.json({ error: 'not found' }, { status: 404 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    step?: string;
    response?: unknown;
    challenge?: string;
    deviceName?: string;
  };

  if (body.step === 'options') {
    const options = await startRegistration(database, SITE.author);
    return NextResponse.json(options, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.step === 'verify' && body.response && body.challenge) {
    const result = await finishRegistration(
      database,
      body.response as Parameters<typeof finishRegistration>[1],
      body.challenge,
      body.deviceName,
    );
    if (!result.ok) return NextResponse.json({ error: result.reason }, { status: 400 });

    const session = createSession(database, 'full');
    const res = NextResponse.json({ ok: true, credentialId: result.credentialId });
    res.cookies.set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
    return res;
  }

  return NextResponse.json({ error: 'bad request' }, { status: 400 });
}
