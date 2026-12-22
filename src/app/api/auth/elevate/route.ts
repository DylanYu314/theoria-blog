import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { assertSameOrigin, refusedOrigin } from '@/lib/assertSameOrigin';
import { checkRateLimit, tooManyRequests } from '@/lib/rate-limit';
import { requireAdmin, NotAuthorisedError } from '@/auth/requireAdmin';
import {
  finishAuthentication,
  origin as expectedOrigin,
  startAuthentication,
} from '@/auth/webauthn';
import { elevateSession } from '@/auth/session';

export const dynamic = 'force-dynamic';

/**
 * Re-opens the 10-minute elevated window on a session I already hold.
 *
 * ⛔ It requires that session first. Without that check this is simply a second
 * sign-in route wearing a different name - anyone could present any assertion
 * and be handed elevation. `requireAdmin('any')` also lets a recovery session
 * re-elevate, which it cannot do, since it has no passkey to touch; that is
 * harmless and keeps one predicate rather than two.
 */
export async function POST(request: Request) {
  /**
   * ⛔ Before anything else, including the origin check. A caller sending
   * thousands of requests should cost this process a map lookup, not a JSON
   * parse and an argon2 verification.
   */
  const limit = checkRateLimit('auth', request.headers, '/api/auth/elevate');
  if (!limit.allowed) return tooManyRequests(limit.retryAfter);

  try {
    assertSameOrigin(request, expectedOrigin());
  } catch (error) {
    return NextResponse.json({ error: refusedOrigin(error) }, { status: 400 });
  }

  let sessionId: string;
  try {
    sessionId = (await requireAdmin('any')).session.id;
  } catch (error) {
    if (error instanceof NotAuthorisedError) {
      return NextResponse.json({ error: 'not found' }, { status: 404 });
    }
    throw error;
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
    if (!result.ok) return NextResponse.json({ error: 'authentication failed' }, { status: 401 });

    const elevatedUntil = elevateSession(database, sessionId);
    return NextResponse.json({ ok: true, elevatedUntil });
  }

  return NextResponse.json({ error: 'bad request' }, { status: 400 });
}
