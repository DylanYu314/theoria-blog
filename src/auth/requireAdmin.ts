import { cookies } from 'next/headers';
import { db } from '@/db/client';
import { SESSION_COOKIE, resolveSession } from './session';
import type { ResolvedSession } from './session';

/**
 * ⭐ THE AUTHORITY. src/proxy.ts does a cheap cookie-shape check and 404s, but
 * that is an optimisation, not a control: Next's own docs warn that a matcher
 * change or a moved Server Action silently removes proxy coverage.
 *
 * Every admin page, route handler and Server Action calls this. Guard 2 (Phase
 * 1) asserts both halves - that every admin module imports it, AND that every
 * admin path 404s unauthenticated, because "the module imports the function" is
 * not "the function was called".
 */

export class NotAuthorisedError extends Error {
  constructor(message = 'not authorised') {
    super(message);
    this.name = 'NotAuthorisedError';
  }
}

export interface AdminContext {
  session: ResolvedSession;
}

/**
 * @param scope 'full' rejects a recovery session. A recovery session exists to
 * register a new passkey and revoke the old one - it must never reach the
 * editor, so 'full' is the default and 'recovery' has to be asked for.
 */
export async function requireAdmin(scope: 'full' | 'any' = 'full'): Promise<AdminContext> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;

  const session = resolveSession(db(), token);
  if (!session) throw new NotAuthorisedError('no valid session');

  if (scope === 'full' && session.scope !== 'full') {
    throw new NotAuthorisedError('recovery sessions cannot reach this route');
  }

  return { session };
}

/** True only while the elevated window is open. See ELEVATION_SECONDS. */
export function isElevated(session: ResolvedSession, now = Math.floor(Date.now() / 1000)): boolean {
  return session.elevatedUntil !== null && session.elevatedUntil > now;
}

export class NotElevatedError extends Error {
  constructor(message = 'this needs a fresh touch of your authenticator') {
    super(message);
    this.name = 'NotElevatedError';
  }
}

/**
 * ⭐ Lock 3 of the four: registering another passkey, or removing one, needs
 * proof of possession from the last 10 minutes - not merely a signed-in cookie
 * that may be 14 days old on a browser I walked away from.
 *
 * ⚠️ NotElevatedError is deliberately NOT NotAuthorisedError. A caller that
 * turned both into a 404 would make "sign in again" indistinguishable from "this
 * route does not exist", and I would sit there re-touching a working key. The
 * route exists and I am allowed to use it; the window just lapsed.
 *
 * @param scope 'any' lets a recovery session through, which is the point of a
 * recovery code: it may add, revoke and regenerate on /admin/security, and reach
 * nothing else.
 */
export async function requireElevatedAdmin(scope: 'full' | 'any' = 'full'): Promise<AdminContext> {
  const context = await requireAdmin(scope);
  if (!isElevated(context.session)) throw new NotElevatedError();
  return context;
}
