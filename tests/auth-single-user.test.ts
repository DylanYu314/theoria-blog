import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { webauthnCredentials } from '../src/db/schema';
import { credentialCount, origin, registrationIsOpen, rpID } from '../src/auth/webauthn';
import type { Db } from '../src/db/client';

/**
 * "Only one user ever", four independent locks. This file covers the two that
 * can be tested without a real authenticator; the elevated-session lock and the
 * route-level 403 arrive with the admin routes, and guard 2 in Phase 1.
 */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-1user-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function addCredential(id = 'cred-1') {
  sqlite
    .prepare('INSERT INTO admin_user (id, display_name) VALUES (1, ?) ON CONFLICT DO NOTHING')
    .run('Your Name');
  sqlite
    .prepare('INSERT INTO webauthn_credentials (id, user_id, public_key) VALUES (?, 1, ?)')
    .run(id, 'fake-key');
}

describe('registration is open only when no credential exists', () => {
  // ⛔ THE CONTROL, and the whole point of this file. A registrationIsOpen that
  // always returned false would look like perfect security and would lock me
  // out of my own blog permanently. Both directions, or neither is evidence.
  it('is OPEN on an empty database', () => {
    expect(credentialCount(db)).toBe(0);
    expect(registrationIsOpen(db)).toBe(true);
  });

  it('is CLOSED once a credential exists', () => {
    addCredential();
    expect(credentialCount(db)).toBe(1);
    expect(registrationIsOpen(db)).toBe(false);
  });

  it('stays closed after that credential is used', () => {
    addCredential();
    sqlite.prepare('UPDATE webauthn_credentials SET last_used_at = unixepoch()').run();
    expect(registrationIsOpen(db)).toBe(false);
  });

  it('reopens only if every credential is deleted', () => {
    addCredential();
    db.delete(webauthnCredentials).run();
    // This is the documented lockout-clear path, so it must actually work.
    expect(registrationIsOpen(db)).toBe(true);
  });
});

describe('the singleton constraint backs it up in the database', () => {
  it('refuses a second admin row', () => {
    addCredential();
    expect(() =>
      sqlite.prepare('INSERT INTO admin_user (id, display_name) VALUES (2, ?)').run('Someone'),
    ).toThrow(/CHECK constraint/i);
  });
});

describe('relying party identity', () => {
  // ⛔ NOT the apex. On yoursite.example the credential would be usable on every
  // subdomain, MiO's included.
  it('is the blog hostname, not the apex', () => {
    expect(rpID({ BLOG_DOMAIN: 'blog.yoursite.example' })).toBe('blog.yoursite.example');
    expect(rpID({ BLOG_DOMAIN: 'blog.yoursite.example' })).not.toBe('yoursite.example');
  });

  it('derives an https origin from it', () => {
    expect(origin({ BLOG_DOMAIN: 'blog.yoursite.example' })).toBe('https://blog.yoursite.example');
  });

  it('falls back to localhost for development only', () => {
    expect(rpID({})).toBe('localhost');
    expect(origin({})).toBe('http://localhost:3000');
  });
});
