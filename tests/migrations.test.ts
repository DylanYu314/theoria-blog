import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { openDatabase } from '../src/db/client';
import { applyMigrations, appliedMigrations, migrationFiles } from '../src/db/migrate';

let dir: string;
let db: BetterSqlite3.Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-'));
  db = openDatabase(join(dir, 'test.db'));
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('migrations', () => {
  it('finds migration files to run', () => {
    // The control for every test below. A glob that silently stops matching is
    // indistinguishable from a project with no migrations, and both would let
    // the rest of this file pass while testing an empty database.
    expect(migrationFiles().length).toBeGreaterThanOrEqual(2);
  });

  it('applies to an empty database and records what it applied', () => {
    const applied = applyMigrations(db);
    expect(applied).toEqual(migrationFiles());
    expect(appliedMigrations(db)).toEqual(migrationFiles());
  });

  it('is idempotent - a second run applies nothing', () => {
    applyMigrations(db);
    expect(applyMigrations(db)).toEqual([]);
  });

  it('creates every table the schema declares', () => {
    applyMigrations(db);
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((r) => (r as { name: string }).name),
    );
    for (const t of [
      'posts', 'post_translations', 'post_revisions', 'post_tags',
      'categories', 'series', 'tags',
      'category_translations', 'series_translations', 'tag_translations',
      'folders', 'folder_translations', 'folder_posts', 'link_embeds',
      'visitor_salts', 'view_unique', 'view_daily', 'referrer_daily', 'country_daily',
      'admin_user', 'webauthn_credentials', 'webauthn_challenges',
      'recovery_codes', 'sessions', 'auth_attempts',
      'jobs', 'settings',
      'post_search', 'post_search_cjk',
    ]) {
      expect(tables.has(t), `missing table: ${t}`).toBe(true);
    }
  });
});

describe('pragmas', () => {
  it('sets WAL, which Litestream requires', () => {
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
  });

  it('enforces foreign keys', () => {
    // SQLite defaults foreign_keys OFF per connection, so every references() in
    // the schema is decorative until the pragma is set. Asserting the pragma
    // value alone would not prove it is doing anything, so this provokes a real
    // violation.
    applyMigrations(db);
    expect(() =>
      db
        .prepare('INSERT INTO post_tags (post_id, tag_id) VALUES (?, ?)')
        .run('no-such-post', 'no-such-tag'),
    ).toThrow(/FOREIGN KEY/i);
  });
});

describe('admin_user is a singleton by constraint', () => {
  beforeEach(() => applyMigrations(db));

  it('accepts id = 1', () => {
    expect(() =>
      db.prepare('INSERT INTO admin_user (id, display_name) VALUES (1, ?)').run('Me'),
    ).not.toThrow();
  });

  it('rejects any other id', () => {
    expect(() =>
      db.prepare('INSERT INTO admin_user (id, display_name) VALUES (2, ?)').run('Someone else'),
    ).toThrow(/CHECK constraint/i);
  });

  it('rejects a second row even when the first exists', () => {
    db.prepare('INSERT INTO admin_user (id, display_name) VALUES (1, ?)').run('Me');
    expect(() =>
      db.prepare('INSERT INTO admin_user (id, display_name) VALUES (1, ?)').run('Impostor'),
    ).toThrow(/UNIQUE|PRIMARY KEY/i);
  });
});
