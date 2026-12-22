import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { assertSameOrigin, refusedOrigin } from '@/lib/assertSameOrigin';
import { checkRateLimit, tooManyRequests } from '@/lib/rate-limit';
import { origin as expectedOrigin } from '@/auth/webauthn';
import { redeemRecoveryCode } from '@/auth/recovery';
import {
  createSession,
  revokeAllSessions,
  sessionCookieOptions,
  SESSION_COOKIE,
} from '@/auth/session';

export const dynamic = 'force-dynamic';

/**
 * Redeeming a code creates a scope='recovery' session, which reaches ONLY
 * /admin/security - register a new passkey, revoke the old one, regenerate
 * codes. Never the editor. requireAdmin() defaults to scope 'full', so a
 * recovery session is rejected everywhere unless a route asks for it.
 */
export async function POST(request: Request) {
  /**
   * ⛔ Before anything else, including the origin check. A caller sending
   * thousands of requests should cost this process a map lookup, not a JSON
   * parse and an argon2 verification.
   */
  const limit = checkRateLimit('auth', request.headers, '/api/auth/recovery');
  if (!limit.allowed) return tooManyRequests(limit.retryAfter);

  try {
    assertSameOrigin(request, expectedOrigin());
  } catch (error) {
    return NextResponse.json({ error: refusedOrigin(error) }, { status: 400 });
  }

  const body = (await request.json().catch(() => ({}))) as { code?: string };
  if (typeof body.code !== 'string') {
    return NextResponse.json({ error: 'bad request' }, { status: 400 });
  }

  const database = db();
  const ok = await redeemRecoveryCode(database, body.code);
  if (!ok) return NextResponse.json({ error: 'invalid code' }, { status: 401 });

  // A recovery redemption means something went wrong. Kill everything else.
  revokeAllSessions(database);

  const session = createSession(database, 'recovery');
  const res = NextResponse.json({ ok: true, scope: 'recovery' });
  res.cookies.set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
  return res;
}
