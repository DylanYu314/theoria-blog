import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import type { Db } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { MAX_ATTEMPTS, backoffSeconds, ensureScheduled, jobHealth, recoverInterrupted, runDue } from '../src/jobs/runner';
import type { Recurring } from '../src/jobs/runner';
import { RECURRING } from '../src/jobs/catalogue';
import { startJobRunner } from '../src/jobs/start';

/** ⭐ #288. The job runner, against a migrated database. */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-jobs-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
});
afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const NOW = 1_800_000_000;
const rows = () => sqlite.prepare('SELECT kind, status, attempts, last_error AS error, run_after AS runAfter FROM jobs ORDER BY run_after').all() as {
  kind: string; status: string; attempts: number; error: string | null; runAfter: number;
}[];
const insert = (kind: string, runAfter: number, status = 'pending') =>
  sqlite.prepare("INSERT INTO jobs (id, kind, status, run_after) VALUES (?, ?, ?, ?)").run(`${kind}-${runAfter}-${Math.random()}`, kind, status, runAfter);

describe('what runs', () => {
  it('a job that is due runs; one due later does not', async () => {
    const handler = vi.fn();
    const recurring: Recurring[] = [{ kind: 'k', next: (now) => now + 3600, handler }];
    insert('k', NOW - 10);
    insert('k', NOW + 600);
    const result = await runDue(db, recurring, NOW);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(result.ran).toEqual(['k']);
    expect(rows().map((r) => r.status)).toEqual(['done', 'pending']);
  });

  /**
   * ⛔ The claim. With ONE due job the select's own status filter already stops a
   * second tick (better-sqlite3 is synchronous, so a tick selects and claims without
   * yielding) — measured: that version of this test passed with the claim deleted.
   * It takes TWO: tick 1 selects both and waits on the first, tick 2 runs the second,
   * and when tick 1 comes back to the second it is only the claim that stops it.
   */
  it('two ticks at once never run a job twice', async () => {
    const calls: string[] = [];
    let release!: () => void;
    const recurring: Recurring[] = [
      { kind: 'a-slow', next: (now) => now + 3600, handler: () => { calls.push('a'); return new Promise<void>((r) => (release = r)); } },
      { kind: 'b', next: (now) => now + 3600, handler: () => { calls.push('b'); } },
    ];
    insert('a-slow', NOW - 2);
    insert('b', NOW - 1);
    const first = runDue(db, recurring, NOW);
    const second = runDue(db, recurring, NOW);
    await new Promise((r) => setTimeout(r, 10));
    release();
    await Promise.all([first, second]);
    expect(calls.sort()).toEqual(['a', 'b']);
  });

  it('a recurring kind always has one job waiting, and never two — and one never run is due NOW', () => {
    const recurring: Recurring[] = [{ kind: 'k', next: (now) => now + 3600, handler: () => undefined }];
    ensureScheduled(db, recurring, NOW);
    ensureScheduled(db, recurring, NOW);
    expect(rows()).toEqual([expect.objectContaining({ kind: 'k', status: 'pending', runAfter: NOW })]);
  });

  it('after it has run, the next one is an interval later', async () => {
    const recurring: Recurring[] = [{ kind: 'k', next: (now) => now + 3600, handler: () => undefined }];
    ensureScheduled(db, recurring, NOW);
    await runDue(db, recurring, NOW);
    expect(rows().filter((r) => r.status === 'pending')).toEqual([expect.objectContaining({ runAfter: NOW + 3600 })]);
  });
});

describe('a job that fails is never silent', () => {
  const boom: Recurring[] = [{ kind: 'boom', next: (now) => now + 3600, handler: () => { throw new Error('the salt table is locked'); } }];

  it('records its error, and is retried after a backoff', async () => {
    insert('boom', NOW - 1);
    const result = await runDue(db, boom, NOW);
    expect(result.failed).toEqual([{ kind: 'boom', error: 'the salt table is locked' }]);
    expect(rows()[0]).toMatchObject({ status: 'pending', attempts: 1, error: 'the salt table is locked', runAfter: NOW + backoffSeconds(1) });
  });

  it(`after ${MAX_ATTEMPTS} attempts it is failed — health counts it, and the schedule carries on`, async () => {
    insert('boom', NOW - 1);
    let now = NOW;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await runDue(db, boom, now);
      now += 3600 * 24;
    }
    const statuses = rows().map((r) => r.status);
    expect(statuses).toContain('failed');
    expect(statuses).toContain('pending'); // ensureScheduled put the next one back
    expect(jobHealth(db, now)).toMatchObject({ failed: 1, lastError: 'the salt table is locked' });
  });

  it('a job of a kind nothing handles fails with that said', async () => {
    insert('forgotten', NOW - 1);
    await runDue(db, [], NOW);
    expect(rows()[0]?.error).toBe('no handler for job kind "forgotten"');
  });
});

describe('health', () => {
  it('nothing late is null; a runner that stopped shows how late', () => {
    insert('k', NOW - 30);
    expect(jobHealth(db, NOW).overdueSeconds).toBeNull();
    expect(jobHealth(db, NOW + 600).overdueSeconds).toBe(630);
  });

  it('a job left running by a dead process is pending again at start-up', () => {
    insert('k', NOW - 1, 'running');
    expect(recoverInterrupted(db)).toBe(1);
    expect(rows()[0]?.status).toBe('pending');
  });
});

describe('housekeeping — the cleanup nothing ever called', () => {
  it('deletes expired sessions and challenges, and keeps live ones', async () => {
    sqlite.prepare("INSERT INTO sessions (id, token_hash, scope, expires_at, last_seen_at, created_at) VALUES ('old', 'h1', 'full', ?, ?, ?)").run(NOW - 10, NOW - 10, NOW - 999);
    sqlite.prepare("INSERT INTO sessions (id, token_hash, scope, expires_at, last_seen_at, created_at) VALUES ('live', 'h2', 'full', ?, ?, ?)").run(NOW + 3600, NOW - 60, NOW - 120);
    sqlite.prepare("INSERT INTO webauthn_challenges (id, challenge, kind, expires_at) VALUES ('old', 'c1', 'login', ?)").run(NOW - 10);
    sqlite.prepare("INSERT INTO webauthn_challenges (id, challenge, kind, expires_at) VALUES ('live', 'c2', 'login', ?)").run(NOW + 300);
    insert('housekeeping', NOW - 1);
    await runDue(db, RECURRING, NOW);
    expect(sqlite.prepare('SELECT id FROM sessions').all()).toEqual([{ id: 'live' }]);
    expect(sqlite.prepare('SELECT id FROM webauthn_challenges').all()).toEqual([{ id: 'live' }]);
  });
});

describe('starting', () => {
  /** ⛔ ADR-0001: the build has no database, and must never need one. */
  it('does not start during the build, or without a database', () => {
    expect(startJobRunner({ NEXT_PHASE: 'phase-production-build', DATABASE_URL: '/x.db' })).toBe(false);
    expect(startJobRunner({})).toBe(false);
  });
});
