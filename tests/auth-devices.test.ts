import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { sessions } from '../src/db/schema';
import {
  ELEVATION_SECONDS,
  createSession,
  elevateSession,
  nowSeconds,
  resolveSession,
  revokeAllSessionsExcept,
} from '../src/auth/session';
import { isElevated } from '../src/auth/requireAdmin';
import { listDevices, revokeDevice } from '../src/auth/devices';
import type { Db } from '../src/db/client';

/**
 * Lock 3 of the four in the plan: adding or removing a passkey needs an elevated
 * session, and removing the last one is refused.
 *
 * ⛔ Every assertion here has its opposite in the same file. A device-add that
 * always refused, or a revoke that always refused, would look like perfect
 * security and would be a lockout - and a suite that only ever asserted the
 * refusal would pass against both.
 */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-devices-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
  sqlite
    .prepare('INSERT INTO admin_user (id, display_name) VALUES (1, ?) ON CONFLICT DO NOTHING')
    .run('Your Name');
});

afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

function addCredential(id: string, deviceName: string | null = null, createdAt = nowSeconds()) {
  sqlite
    .prepare(
      'INSERT INTO webauthn_credentials (id, user_id, public_key, device_name, created_at) VALUES (?, 1, ?, ?, ?)',
    )
    .run(id, `key-${id}`, deviceName, createdAt);
}

const credentialIds = () =>
  (sqlite.prepare('SELECT id FROM webauthn_credentials').all() as { id: string }[]).map((r) => r.id);

// ---------------------------------------------------------------------------
// The elevated window
// ---------------------------------------------------------------------------

describe('the elevated window', () => {
  // ⛔ THE CONTROL. isElevated() returned false for every session before this
  // change, because nothing wrote the column - a lock that is always closed.
  // Without this assertion the three below would pass against exactly that.
  it('is OPEN on a session that was just created', () => {
    const now = nowSeconds();
    const { token } = createSession(db, 'full', now);
    const session = resolveSession(db, token, now);
    expect(session).not.toBeNull();
    expect(isElevated(session!, now)).toBe(true);
  });

  it('is CLOSED once the window has passed', () => {
    const now = nowSeconds();
    const { token } = createSession(db, 'full', now);
    const later = now + ELEVATION_SECONDS + 1;
    const session = resolveSession(db, token, later);
    expect(session).not.toBeNull();
    // Still signed in - the 14-day session is untouched. Only elevation lapsed.
    expect(isElevated(session!, later)).toBe(false);
  });

  it('is CLOSED on a session that never had a window', () => {
    const now = nowSeconds();
    const { token, id } = createSession(db, 'full', now);
    db.update(sessions).set({ elevatedUntil: null }).where(eq(sessions.id, id)).run();
    const session = resolveSession(db, token, now);
    expect(isElevated(session!, now)).toBe(false);
  });

  it('re-opens on a fresh touch, without issuing a new session', () => {
    const now = nowSeconds();
    const { token, id } = createSession(db, 'full', now);
    const later = now + ELEVATION_SECONDS + 1;
    expect(isElevated(resolveSession(db, token, later)!, later)).toBe(false);

    elevateSession(db, id, later);

    const after = resolveSession(db, token, later);
    expect(isElevated(after!, later)).toBe(true);
    // ⚠️ The same session, not a replacement. A route that quietly swapped my
    // cookie would sign out every other tab as a side effect of one touch.
    expect(after!.id).toBe(id);
    expect(db.select().from(sessions).all()).toHaveLength(1);
  });

  it('lasts ten minutes', () => {
    // Pinned so a change to the number is a deliberate edit to this line, not a
    // silent widening of how long an unattended browser stays armed.
    expect(ELEVATION_SECONDS).toBe(600);
  });

  it('is open on a recovery session too - redeeming a code IS the proof', () => {
    const now = nowSeconds();
    const { token } = createSession(db, 'recovery', now);
    const session = resolveSession(db, token, now);
    expect(session!.scope).toBe('recovery');
    expect(isElevated(session!, now)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

describe('listing passkeys', () => {
  it('returns none when none exist', () => {
    expect(listDevices(db)).toEqual([]);
  });

  it('returns every passkey, oldest first', () => {
    addCredential('cred-b', 'phone', 2000);
    addCredential('cred-a', 'laptop', 1000);
    expect(listDevices(db).map((d) => d.id)).toEqual(['cred-a', 'cred-b']);
  });

  // ⚠️ There is no cap. The four locks are about one USER, not one device.
  it('holds as many as I register', () => {
    for (let i = 0; i < 5; i++) addCredential(`cred-${i}`, `device ${i}`, 1000 + i);
    expect(listDevices(db)).toHaveLength(5);
  });
});

// ---------------------------------------------------------------------------
// Revoking
// ---------------------------------------------------------------------------

describe('revoking a passkey', () => {
  it('REFUSES the last one', () => {
    addCredential('only');
    const { id } = createSession(db);
    expect(revokeDevice(db, 'only', id)).toEqual({ ok: false, reason: 'last-credential' });
    // ⛔ And it is still there. A refusal that deleted the row anyway would
    // return the right object and lock me out regardless.
    expect(credentialIds()).toEqual(['only']);
  });

  // ⛔ THE CONTROL for the test above. Without it, a revokeDevice() that refused
  // everything unconditionally would pass and I would never be able to remove a
  // stolen key.
  it('SUCCEEDS on one that is not the last', () => {
    addCredential('laptop');
    addCredential('phone');
    const { id } = createSession(db);
    expect(revokeDevice(db, 'phone', id)).toEqual({ ok: true });
    expect(credentialIds()).toEqual(['laptop']);
  });

  it('refuses down to exactly one, never to zero', () => {
    addCredential('a');
    addCredential('b');
    addCredential('c');
    const { id } = createSession(db);
    expect(revokeDevice(db, 'c', id).ok).toBe(true);
    expect(revokeDevice(db, 'b', id).ok).toBe(true);
    expect(revokeDevice(db, 'a', id)).toEqual({ ok: false, reason: 'last-credential' });
    expect(credentialIds()).toEqual(['a']);
  });

  it('reports an id that does not exist, rather than pretending it worked', () => {
    addCredential('laptop');
    addCredential('phone');
    const { id } = createSession(db);
    expect(revokeDevice(db, 'never-registered', id)).toEqual({
      ok: false,
      reason: 'unknown-credential',
    });
    expect(credentialIds()).toHaveLength(2);
  });

  it('signs out every other session, and keeps mine', () => {
    // ⛔ The point of the whole feature in the stolen-device case. Deleting the
    // credential stops it signing in AGAIN; the session it already holds lasts
    // 14 days. Leaving that alive removes the key and locks out nobody.
    addCredential('laptop');
    addCredential('stolen-phone');
    const now = nowSeconds();
    const mine = createSession(db, 'full', now);
    const theirs = createSession(db, 'full', now);

    expect(revokeDevice(db, 'stolen-phone', mine.id).ok).toBe(true);

    expect(resolveSession(db, mine.token, now)).not.toBeNull();
    expect(resolveSession(db, theirs.token, now)).toBeNull();
  });
});

describe('revokeAllSessionsExcept', () => {
  it('keeps exactly the one named', () => {
    const now = nowSeconds();
    const keep = createSession(db, 'full', now);
    const a = createSession(db, 'full', now);
    const b = createSession(db, 'full', now);

    revokeAllSessionsExcept(db, keep.id, now);

    expect(resolveSession(db, keep.token, now)).not.toBeNull();
    expect(resolveSession(db, a.token, now)).toBeNull();
    expect(resolveSession(db, b.token, now)).toBeNull();
  });

  // The control: an id that matches nothing must revoke everything, not nothing.
  // A typo'd session id failing open would leave a thief signed in.
  it('revokes everything when the named session does not exist', () => {
    const now = nowSeconds();
    const a = createSession(db, 'full', now);
    revokeAllSessionsExcept(db, 'no-such-session', now);
    expect(resolveSession(db, a.token, now)).toBeNull();
  });
});
