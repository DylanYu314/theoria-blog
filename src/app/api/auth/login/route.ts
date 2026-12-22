import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { assertSameOrigin, refusedOrigin } from '@/lib/assertSameOrigin';
import { checkRateLimit, tooManyRequests } from '@/lib/rate-limit';
import { finishAuthentication, origin as expectedOrigin, startAuthentication } from '@/auth/webauthn';
import { createSession, sessionCookieOptions, SESSION_COOKIE } from '@/auth/session';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  /**
   * ⛔ Before anything else, including the origin check. A caller sending
   * thousands of requests should cost this process a map lookup, not a JSON
   * parse and an argon2 verification.
   */
  const limit = checkRateLimit('auth', request.headers, '/api/auth/login');
  if (!limit.allowed) return tooManyRequests(limit.retryAfter);

  try {
    assertSameOrigin(request, expectedOrigin());
  } catch (error) {
    return NextResponse.json({ error: refusedOrigin(error) }, { status: 400 });
  }

  const database = db();
  const body = (await request.json().catch(() => ({}))) as {
    step?: string;
    response?: unknown;
    challenge?: string;
  };

  if (body.step === 'options') {
    const options = await startAuthentication(database);
    return NextResponse.json(options, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.step === 'verify' && body.response && body.challenge) {
    const result = await finishAuthentication(
      database,
      body.response as Parameters<typeof finishAuthentication>[1],
      body.challenge,
    );
    // ⚠️ One generic message for every failure: an unknown credential and a bad
    // assertion must be indistinguishable from outside.
    if (!result.ok) return NextResponse.json({ error: 'authentication failed' }, { status: 401 });

    const session = createSession(database, 'full');
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
    return res;
  }

  return NextResponse.json({ error: 'bad request' }, { status: 400 });
}
