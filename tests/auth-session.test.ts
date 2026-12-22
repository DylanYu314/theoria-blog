import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createClient, openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { sessions } from '../src/db/schema';
import {
  ABSOLUTE_LIFETIME_SECONDS,
  IDLE_LIFETIME_SECONDS,
  createSession,
  deleteExpiredSessions,
  hashToken,
  nowSeconds,
  resolveSession,
  revokeAllSessions,
  revokeSession,
  sessionCookieOptions,
  tokenMatches,
} from '../src/auth/session';
import type { Db } from '../src/db/client';

let dir: string;
let db: Db;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-sess-'));
  const path = join(dir, 'test.db');
  applyMigrations(openDatabase(path));
  db = createClient(path);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('session tokens', () => {
  it('stores only the hash, never the token', () => {
    const { token } = createSession(db);
    const rows = db.select().from(sessions).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).toBe(hashToken(token));
    // ⛔ The control that matters: the plaintext must appear nowhere in the row.
    // A Litestream replica of this database is on R2.
    expect(JSON.stringify(rows[0])).not.toContain(token);
  });

  it('issues a different token every time', () => {
    expect(createSession(db).token).not.toBe(createSession(db).token);
  });

  it('compares tokens without leaking length mismatches as errors', () => {
    expect(tokenMatches('abc', 'abc')).toBe(true);
    expect(tokenMatches('abc', 'abd')).toBe(false);
    expect(tokenMatches('abc', 'abcd')).toBe(false);
  });
});

describe('resolving a session', () => {
  it('accepts a fresh token', () => {
    const { token } = createSession(db);
    expect(resolveSession(db, token)).not.toBeNull();
  });

  // Each of these is a control on the test above: if resolveSession returned a
  // session unconditionally, only these would catch it.
  it('rejects an unknown token', () => {
    createSession(db);
    expect(resolveSession(db, 'not-a-real-token')).toBeNull();
  });

  it('rejects an absent token', () => {
    expect(resolveSession(db, undefined)).toBeNull();
  });

  it('rejects a revoked session', () => {
    const { token, id } = createSession(db);
    revokeSession(db, id);
    expect(resolveSession(db, token)).toBeNull();
  });

  it('rejects a session past its absolute lifetime even when actively used', () => {
    // ⛔ This fixture keeps the session ACTIVE - lastSeenAt is 10 seconds old -
    // so the idle check cannot fire and only the absolute check can reject it.
    //
    // The first version of this test jumped straight to now + 14 days, where
    // the idle check also fires. Deleting the absolute check left the suite
    // green: the case was covered by a rule I was not testing. Same mistake as
    // the .gitignore fixtures in #1.
    const now = nowSeconds();
    const { token, id } = createSession(db, 'full', now);
    const wayLater = now + ABSOLUTE_LIFETIME_SECONDS + 1;
    db.update(sessions).set({ lastSeenAt: wayLater - 10 }).where(eq(sessions.id, id)).run();

    // Proof the idle rule is NOT what rejects this: it is well inside the window.
    expect(wayLater - (wayLater - 10)).toBeLessThan(IDLE_LIFETIME_SECONDS);
    expect(resolveSession(db, token, wayLater)).toBeNull();
  });

  it('rejects a session idle too long, even within its absolute lifetime', () => {
    const now = nowSeconds();
    const { token } = createSession(db, 'full', now);
    const later = now + IDLE_LIFETIME_SECONDS + 1;
    expect(later).toBeLessThan(now + ABSOLUTE_LIFETIME_SECONDS); // the point of the test
    expect(resolveSession(db, token, later)).toBeNull();
  });

  it('extends the idle window on use', () => {
    const now = nowSeconds();
    const { token } = createSession(db, 'full', now);
    const halfway = now + IDLE_LIFETIME_SECONDS - 10;
    expect(resolveSession(db, token, halfway)).not.toBeNull();
    // Idle window restarts from `halfway`, so this is still valid.
    expect(resolveSession(db, token, halfway + IDLE_LIFETIME_SECONDS - 10)).not.toBeNull();
  });

  it('revokes every session at once', () => {
    const a = createSession(db);
    const b = createSession(db);
    revokeAllSessions(db);
    expect(resolveSession(db, a.token)).toBeNull();
    expect(resolveSession(db, b.token)).toBeNull();
  });

  it('prunes expired rows', () => {
    const now = nowSeconds();
    createSession(db, 'full', now - ABSOLUTE_LIFETIME_SECONDS - 10);
    createSession(db, 'full', now);
    deleteExpiredSessions(db, now);
    expect(db.select().from(sessions).all()).toHaveLength(1);
  });
});

describe('session scope', () => {
  it('records the scope it was created with', () => {
    const { token } = createSession(db, 'recovery');
    expect(resolveSession(db, token)!.scope).toBe('recovery');
  });

  it('defaults to full', () => {
    const { token } = createSession(db);
    expect(resolveSession(db, token)!.scope).toBe('full');
  });
});

describe('cookie options', () => {
  // ⛔ __Host- requires Secure, Path=/ and NO Domain. That prefix is what stops
  // other.yoursite.example from setting a cookie this app would read.
  it('are what the __Host- prefix requires', () => {
    const o = sessionCookieOptions(nowSeconds() + 60);
    expect(o.secure).toBe(true);
    expect(o.httpOnly).toBe(true);
    expect(o.path).toBe('/');
    expect(o.sameSite).toBe('lax');
    expect(o).not.toHaveProperty('domain');
  });
});
