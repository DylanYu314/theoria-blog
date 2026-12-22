import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { listAdminPosts } from '../src/db/queries/posts';
import { SCHEDULED_OFFSET_DAYS, TITLES, scheduledForOrdinal, seedPosts } from '../src/db/seed';
import type { Db } from '../src/db/client';
import type { PostStatus } from '../src/db/queries/publish';

/**
 * ⭐ Issue #98. The seeded corpus had four scheduled posts and every one of them
 * had scheduled_for = NULL, so the whole stress corpus rendered "no publish date
 * set" - the exact string #83 exists to prevent. #83's own tests never noticed,
 * because they build their own fixture.
 *
 * ⛔ These run the REAL seedPosts against a REAL database and read the rows
 * back. Asserting that the seeder "passes scheduledFor" would be asserting the
 * instruction; the result is what the admin list gets.
 */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
const NOW = 1_800_000_000;

/**
 * ⚠️ A small corpus, not TITLES, so the test is fast - but one that keeps the
 * shape that matters: more than one scheduled post, and a non-scheduled post of
 * every other status to prove the column is not written indiscriminately.
 */
const SMALL: [string, PostStatus][] = [
  ['A published one', 'published'],
  ['A scheduled one', 'scheduled'],
  ['A draft one', 'draft'],
  ['Another scheduled one', 'scheduled'],
  ['An archived one', 'archived'],
];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-seed-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
});

afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('the seeded corpus', () => {
  it('⛔ THE RULE — no seeded scheduled post is scheduled for nothing', async () => {
    await seedPosts(db, SMALL, NOW);
    const { items } = listAdminPosts(db, { status: 'scheduled', query: '' });

    // ⛔ THE CONTROL, first. "No scheduled post lacks a date" is true of a
    // corpus with no scheduled posts at all, which is exactly the shape the bug
    // had. Count them before believing anything about them.
    expect(items.length).toBe(2);

    for (const item of items) {
      expect(item.scheduledFor, `${item.title} is scheduled for nothing`).not.toBeNull();
      expect(typeof item.scheduledFor).toBe('number');
    }
  });

  it('⭐ at least one scheduled post is in the PAST', async () => {
    await seedPosts(db, SMALL, NOW);
    const { items } = listAdminPosts(db, { status: 'scheduled', query: '' });

    expect(items.length).toBeGreaterThan(0);
    const past = items.filter((i) => i.scheduledFor !== null && i.scheduledFor < NOW);
    // A post whose moment came and went is the row I would never create by
    // hand, and the one most likely to be rendered wrongly.
    expect(past.length).toBeGreaterThanOrEqual(1);
  });

  it('⛔ the date is written ONLY to scheduled posts', async () => {
    await seedPosts(db, SMALL, NOW);
    const { items } = listAdminPosts(db, { status: 'all', query: '' });

    const others = items.filter((i) => i.status !== 'scheduled');
    // The control: there ARE other posts, or "none of them has a date" is
    // vacuous.
    expect(others.length).toBeGreaterThanOrEqual(2);
    for (const item of others) {
      expect(item.scheduledFor, `${item.title} should not have a scheduled date`).toBeNull();
    }
  });

  it('⚠️ scheduled dates are spread, not all the same day', async () => {
    await seedPosts(db, SMALL, NOW);
    const { items } = listAdminPosts(db, { status: 'scheduled', query: '' });
    const distinct = new Set(items.map((i) => i.scheduledFor));
    expect(distinct.size).toBe(items.length);
  });

  it('the real TITLES list still contains scheduled posts to seed', () => {
    // ⛔ If the corpus ever loses its scheduled entries, every assertion above
    // keeps passing against SMALL while the actual stress database goes back to
    // having nothing to show. This is the link between the two.
    const scheduled = TITLES.filter(([, status]) => status === 'scheduled');
    expect(scheduled.length).toBeGreaterThanOrEqual(2);
  });
});

describe('scheduledForOrdinal', () => {
  it('⭐ the offsets include a past one, or the interesting case is never seeded', () => {
    expect(SCHEDULED_OFFSET_DAYS.some((d) => d < 0)).toBe(true);
    expect(SCHEDULED_OFFSET_DAYS.some((d) => d > 0)).toBe(true);
  });

  it('turns an ordinal into a timestamp either side of now', () => {
    expect(scheduledForOrdinal(0, NOW)).toBeLessThan(NOW);
    expect(scheduledForOrdinal(1, NOW)).toBeGreaterThan(NOW);
  });
});
