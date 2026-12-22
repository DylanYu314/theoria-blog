import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import type { Db } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { savePost } from '../src/db/queries/publish';
import type { PostStatus } from '../src/db/queries/publish';
import { storageStats, streaksFrom, weekStart, writingStats } from '../src/db/queries/stats';
import { renderPost } from '../src/render/publish';

/** ⭐ #287. The writing stats, against a migrated database with an awkward fixture. */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-stats-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
});
afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const DAY = 86_400;
const WEEK = 7 * DAY;
// Wednesday 21 October 2026, 12:00 UTC
const NOW = Date.UTC(2026, 9, 21, 12) / 1000;

const words = (n: number) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: Array.from({ length: n }, () => 'word').join(' ') }] }],
});

let n = 0;
async function post(at: number, wordCount: number, status: PostStatus = 'published') {
  const doc = words(wordCount);
  return savePost(db, { slug: `p-${n++}`, locale: 'en', title: 'T', docJson: doc, status, rendered: await renderPost(doc), now: at });
}

describe('weeks start on Monday, UTC', () => {
  it('Sunday 23:59 and Monday 00:00 are different weeks; Monday and the next Sunday are one', () => {
    const monday = Date.UTC(2026, 9, 19) / 1000;
    expect(weekStart(monday - 60)).toBe(monday - WEEK);
    expect(weekStart(monday)).toBe(monday);
    expect(weekStart(monday + 6 * DAY + 23 * 3600)).toBe(monday);
  });
});

describe('streaks', () => {
  const thisWeek = weekStart(NOW);
  const weeksAgo = (k: number) => thisWeek - k * WEEK + 3600;

  /** ⛔ Current and longest DIFFER here, so a function returning one for both fails. */
  it('a run of three, a gap, then last week: current 1, longest 3', () => {
    expect(streaksFrom([weeksAgo(6), weeksAgo(5), weeksAgo(4), weeksAgo(1)], NOW)).toEqual({ current: 1, longest: 3 });
  });

  it('this week has not ended: a run up to LAST week is still current', () => {
    expect(streaksFrom([weeksAgo(2), weeksAgo(1)], NOW).current).toBe(2);
    expect(streaksFrom([weeksAgo(2), weeksAgo(1), weeksAgo(0)], NOW).current).toBe(3);
  });

  it('a run that ended two weeks ago is not current', () => {
    expect(streaksFrom([weeksAgo(3), weeksAgo(2)], NOW)).toEqual({ current: 0, longest: 2 });
  });

  it('two posts in one week are one week', () => {
    expect(streaksFrom([weeksAgo(1), weeksAgo(1) + DAY], NOW)).toEqual({ current: 1, longest: 1 });
  });
});

describe('writingStats', () => {
  it('counts published posts only, by month, with the empty months in place', async () => {
    await post(Date.UTC(2026, 7, 10) / 1000, 100); // August
    await post(Date.UTC(2026, 7, 20) / 1000, 300); // August
    await post(Date.UTC(2026, 9, 12) / 1000, 200); // October — September empty
    await post(Date.UTC(2026, 9, 13) / 1000, 5000, 'draft'); // ⛔ not counted
    const archived = await post(Date.UTC(2026, 8, 1) / 1000, 7000); // published, then taken back
    sqlite.prepare("UPDATE posts SET status = 'archived' WHERE id = ?").run(archived.id);

    const stats = writingStats(db, NOW);
    expect(stats).toMatchObject({ posts: 3, totalWords: 600, wordsPerPost: 200 });
    expect(stats.perMonth).toEqual([
      { month: '2026-08', posts: 2, words: 400 },
      { month: '2026-09', posts: 0, words: 0 },
      { month: '2026-10', posts: 1, words: 200 },
    ]);
  });

  it('nothing published is zeros and an empty list, not NaN', () => {
    expect(writingStats(db, NOW)).toEqual({ posts: 0, totalWords: 0, wordsPerPost: 0, perMonth: [], streaks: { current: 0, longest: 0 } });
  });
});

describe('storageStats', () => {
  it('the table I fill is the largest, and the total is the file’s pages', async () => {
    for (let i = 0; i < 20; i++) await post(Date.UTC(2026, 9, 1) / 1000 + i, 3000);
    const storage = storageStats(sqlite);
    expect(storage.tables[0]!.name).toBe('post_translations');
    const pages = (sqlite.pragma('page_count', { simple: true }) as number) * (sqlite.pragma('page_size', { simple: true }) as number);
    expect(storage.bytes).toBe(pages);
    // and it is the 20 × 3,000 words that made it so, not an index or the schema
    expect(storage.tables[0]!.bytes).toBeGreaterThan(100_000);
  });
});
