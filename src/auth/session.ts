import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull, lt, ne, or } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { Db } from '@/db/client';
import { sessions } from '@/db/schema';

/**
 * Opaque random token, not a JWT: this app has a database, revocation has to be
 * immediate, and a signing key would be one more secret for no benefit.
 *
 * ⛔ Only the SHA-256 of the token is stored. A database leak - or a Litestream
 * replica on R2 - then hands nobody a live session.
 */

export const SESSION_COOKIE = '__Host-blog_session';
export const ABSOLUTE_LIFETIME_SECONDS = 14 * 24 * 60 * 60; // 14 days
export const IDLE_LIFETIME_SECONDS = 24 * 60 * 60; // 24 hours

/**
 * ⭐ The elevated window - "you proved possession of an authenticator this
 * recently". A 14-day session is right for writing posts and wrong for changing
 * which devices can sign in, so security operations need this second, much
 * shorter clock running as well.
 *
 * 10 minutes: long enough for one whole sitting (add a passkey, name it, revoke
 * the old one, regenerate and print codes) without re-touching, short enough
 * that a browser I walked away from is not still armed. Re-elevating is one
 * touch at /api/auth/elevate.
 */
export const ELEVATION_SECONDS = 10 * 60;

export type SessionScope = 'full' | 'recovery';

export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Constant-time compare, so a token cannot be recovered by timing. */
export function tokenMatches(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export const nowSeconds = () => Math.floor(Date.now() / 1000);

export interface CreatedSession {
  token: string;
  id: string;
  expiresAt: number;
}

/**
 * ⭐ Every path that reaches here has just presented fresh proof of possession -
 * a WebAuthn assertion (sign-in), an attestation (enrolment), or a printed
 * recovery code. So a new session starts elevated: demanding a second touch ten
 * seconds after the first tests nothing new and trains me to dismiss the
 * prompt. The clock still decays, which is the part that matters - a 14-day
 * session is never permanently elevated.
 */
export function createSession(
  db: Db,
  scope: SessionScope = 'full',
  now: number = nowSeconds(),
): CreatedSession {
  const token = generateToken();
  const id = ulid();
  const expiresAt = now + ABSOLUTE_LIFETIME_SECONDS;
  db.insert(sessions)
    .values({
      id,
      tokenHash: hashToken(token),
      scope,
      elevatedUntil: now + ELEVATION_SECONDS,
      expiresAt,
      lastSeenAt: now,
      createdAt: now,
    })
    .run();
  return { token, id, expiresAt };
}

/** Re-opens the window on a session I already hold, after a fresh assertion. */
export function elevateSession(db: Db, id: string, now: number = nowSeconds()): number {
  const elevatedUntil = now + ELEVATION_SECONDS;
  db.update(sessions).set({ elevatedUntil }).where(eq(sessions.id, id)).run();
  return elevatedUntil;
}

export interface ResolvedSession {
  id: string;
  scope: SessionScope;
  elevatedUntil: number | null;
}

/**
 * Returns the session only if it is unrevoked, within its absolute lifetime,
 * AND within the idle window. All three are checked here rather than by the
 * caller, so a handler cannot accidentally accept a stale session by forgetting
 * one of them.
 */
export function resolveSession(
  db: Db,
  token: string | undefined,
  now: number = nowSeconds(),
): ResolvedSession | null {
  if (!token) return null;

  const row = db
    .select()
    .from(sessions)
    .where(and(eq(sessions.tokenHash, hashToken(token)), isNull(sessions.revokedAt)))
    .get();

  if (!row) return null;
  if (row.expiresAt <= now) return null;
  if (now - row.lastSeenAt > IDLE_LIFETIME_SECONDS) return null;

  db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, row.id)).run();

  return {
    id: row.id,
    scope: row.scope,
    elevatedUntil: row.elevatedUntil,
  };
}

export function revokeSession(db: Db, id: string, now: number = nowSeconds()): void {
  db.update(sessions).set({ revokedAt: now }).where(eq(sessions.id, id)).run();
}

/** Used when a recovery code is redeemed: every existing session is killed. */
export function revokeAllSessions(db: Db, now: number = nowSeconds()): void {
  db.update(sessions).set({ revokedAt: now }).where(isNull(sessions.revokedAt)).run();
}

/**
 * ⭐ Used when a passkey is revoked. Deleting the credential stops it signing in
 * AGAIN; it does nothing about the session that credential already holds, which
 * lasts 14 days. If the device was stolen rather than lost, removing the key and
 * leaving the session alive locks out nobody.
 *
 * Sessions do not record which credential created them, so there is no way to
 * kill exactly the right one - and guessing wrong here fails open. Killing every
 * session but my own is the choice that cannot leave the thief signed in; the
 * cost is that my other devices have to sign in again, which is one touch.
 */
export function revokeAllSessionsExcept(
  db: Db,
  keepId: string,
  now: number = nowSeconds(),
): void {
  db.update(sessions)
    .set({ revokedAt: now })
    .where(and(isNull(sessions.revokedAt), ne(sessions.id, keepId)))
    .run();
}

export function deleteExpiredSessions(db: Db, now: number = nowSeconds()): void {
  db.delete(sessions)
    .where(or(lt(sessions.expiresAt, now), lt(sessions.lastSeenAt, now - IDLE_LIFETIME_SECONDS)))
    .run();
}

/**
 * ⛔ __Host- prefix requires Secure, Path=/ and NO Domain attribute. That is
 * what stops a sibling subdomain (other.yoursite.example) from setting a cookie this app
 * would read.
 */
export function sessionCookieOptions(expiresAt: number) {
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'lax' as const,
    path: '/',
    expires: new Date(expiresAt * 1000),
  };
}
