import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { buildHealth, commitSha, isDbWritable, migrationState, startedAt } from '../src/lib/health';

let dir: string;
let path: string;
let db: BetterSqlite3.Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-health-'));
  path = join(dir, 'test.db');
  db = openDatabase(path);
});

afterEach(() => {
  try { db.close(); } catch { /* already closed */ }
  rmSync(dir, { recursive: true, force: true });
});

describe('commit', () => {
  it('reports the sha it was built with', () => {
    expect(commitSha({ GIT_SHA: 'abc1234' })).toBe('abc1234');
  });

  // ⛔ "unknown" means the image was built by something other than the
  // documented workflow, and the drift check treats it as drift. Both halves
  // are asserted because only ever seeing the good case would not prove the
  // fallback exists.
  it('reports "unknown" when GIT_SHA is absent', () => {
    expect(commitSha({})).toBe('unknown');
  });

  it('reports "unknown" when GIT_SHA is empty or blank', () => {
    expect(commitSha({ GIT_SHA: '' })).toBe('unknown');
    expect(commitSha({ GIT_SHA: '   ' })).toBe('unknown');
  });
});

describe('startedAt', () => {
  it('is a valid ISO timestamp', () => {
    expect(new Date(startedAt()).getTime()).toBeGreaterThan(0);
  });

  // Guard 1 asserts this value is UNCHANGED across a publish to prove nothing
  // restarted. If it drifted between calls the guard would fail at random and
  // be assumed flaky.
  it('is identical across calls within one process', () => {
    expect(startedAt()).toBe(startedAt());
  });
});

describe('dbWritable', () => {
  it('is true for a writable database', () => {
    expect(isDbWritable(db)).toBe(true);
  });

  // The control. Without it, a function that returned `true` unconditionally
  // would pass the test above, and health would report a read-only database as
  // healthy - which is the exact situation this field exists to catch.
  it('is false for a read-only database', () => {
    applyMigrations(db);
    db.close();
    const ro = new Database(path, { readonly: true });
    try {
      expect(isDbWritable(ro)).toBe(false);
    } finally {
      ro.close();
    }
  });

  it('writes nothing - a health check must not cause replication churn', () => {
    applyMigrations(db);
    const before = db.prepare('SELECT count(*) AS c FROM settings').get() as { c: number };
    isDbWritable(db);
    const after = db.prepare('SELECT count(*) AS c FROM settings').get() as { c: number };
    expect(after.c).toBe(before.c);

    // The probe creates a table and rolls it back. If the rollback ever stopped
    // working, the table would persist and Litestream would ship it.
    const leftover = db
      .prepare("SELECT count(*) AS c FROM sqlite_master WHERE name = '__health_probe'")
      .get() as { c: number };
    expect(leftover.c).toBe(0);
  });
});

describe('migrations', () => {
  it('reports everything pending on an empty database', () => {
    const state = migrationState(db);
    expect(state.applied).toBe(0);
    expect(state.pending).toBeGreaterThan(0);
  });

  it('reports nothing pending once migrated', () => {
    applyMigrations(db);
    const state = migrationState(db);
    expect(state.applied).toBeGreaterThanOrEqual(2);
    expect(state.pending).toBe(0);
  });
});

describe('buildHealth', () => {
  it('is ok once migrated and writable', () => {
    applyMigrations(db);
    const h = buildHealth(db, { GIT_SHA: 'deadbee' });
    expect(h.status).toBe('ok');
    expect(h.commit).toBe('deadbee');
    expect(h.dbWritable).toBe(true);
    expect(h.migrations.pending).toBe(0);
    expect(h.posts).toBe(0);
  });

  it('is degraded when migrations have not run', () => {
    const h = buildHealth(db, {});
    expect(h.status).toBe('degraded');
  });

  it('counts only published posts', () => {
    applyMigrations(db);
    const insert = db.prepare('INSERT INTO posts (id, slug, status) VALUES (?, ?, ?)');
    insert.run('p1', 'published-one', 'published');
    insert.run('p2', 'a-draft', 'draft');
    insert.run('p3', 'published-two', 'published');
    // The control is p2: if this returned every row, the count would be 3 and
    // the field would be meaningless.
    expect(buildHealth(db).posts).toBe(2);
  });

  it('reports litestream as null until it exists, not 0', () => {
    // 0 would read as "synced one second ago" and the drift check - which fires
    // above 900 - would never trigger on a replication that never started.
    applyMigrations(db);
    expect(buildHealth(db).litestreamLastSyncSeconds).toBeNull();
  });
});
