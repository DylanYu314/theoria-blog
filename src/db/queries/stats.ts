import { and, eq, isNotNull } from 'drizzle-orm';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '@/db/client';
import { posts, postTranslations } from '@/db/schema';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import { readable } from './readable';

/**
 * ⭐ #287, Part 9 Phase 4 and §2.2. The writing stats, and how big the database is.
 *
 * ⛔ PUBLISHED posts only, dated by `published_at` — a draft is not writing I have
 * done yet, and an archived post is writing I took back. Both are in the test's
 * fixture so a query that forgot the filter would be visibly wrong.
 *
 * ⚠️ A streak is counted in WEEKS with at least one post (my call, #287): a daily
 * streak would be zero almost always, which is a number that says nothing.
 */

const WEEK = 7 * 86_400;

/** The Monday 00:00 UTC that starts the week `seconds` is in. */
export function weekStart(seconds: number): number {
  const day = Math.floor(seconds / 86_400);
  // 1970-01-01 was a Thursday: day 0 is Thursday, so Monday is day -3.
  const sinceMonday = (((day + 3) % 7) + 7) % 7;
  return (day - sinceMonday) * 86_400;
}

export function monthKey(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 7);
}

export interface Streaks {
  /** Weeks in a row with a post, ending this week — or last week, if this one has none YET. */
  current: number;
  longest: number;
}

export function streaksFrom(publishedAt: number[], now: number): Streaks {
  const weeks = [...new Set(publishedAt.map(weekStart))].sort((a, b) => a - b);
  let longest = 0;
  let run = 0;
  for (let i = 0; i < weeks.length; i++) {
    run = i > 0 && weeks[i]! - weeks[i - 1]! === WEEK ? run + 1 : 1;
    longest = Math.max(longest, run);
  }
  /**
   * ⚠️ This week has not ended. A streak that drops to zero every Monday morning until
   * I post would be telling me I broke it before I could have — so a run that ends LAST
   * week still counts as current; one that ends earlier does not.
   */
  const thisWeek = weekStart(now);
  const set = new Set(weeks);
  let cursor = set.has(thisWeek) ? thisWeek : thisWeek - WEEK;
  let current = 0;
  while (set.has(cursor)) {
    current++;
    cursor -= WEEK;
  }
  return { current, longest };
}

export interface WritingStats {
  posts: number;
  totalWords: number;
  wordsPerPost: number;
  /** Every month from the first post to now, oldest first — including the empty ones. */
  perMonth: { month: string; posts: number; words: number }[];
  streaks: Streaks;
}

/** `now` is a parameter so a test can fix the date; the page leaves it to the clock. */
export function writingStats(db: Db, now: number = Math.floor(Date.now() / 1000), locale: string = DEFAULT_LOCALE): WritingStats {
  const rows = db
    .select({ publishedAt: posts.publishedAt, words: postTranslations.wordCount })
    .from(posts)
    .innerJoin(postTranslations, eq(postTranslations.postId, posts.id))
    .where(and(readable(locale), isNotNull(posts.publishedAt)))
    .all() as { publishedAt: number; words: number }[];

  const totalWords = rows.reduce((sum, row) => sum + row.words, 0);
  const byMonth = new Map<string, { posts: number; words: number }>();
  for (const row of rows) {
    const key = monthKey(row.publishedAt);
    const month = byMonth.get(key) ?? { posts: 0, words: 0 };
    month.posts++;
    month.words += row.words;
    byMonth.set(key, month);
  }

  const perMonth: WritingStats['perMonth'] = [];
  if (rows.length > 0) {
    const first = Math.min(...rows.map((row) => row.publishedAt));
    const cursor = new Date(Date.UTC(new Date(first * 1000).getUTCFullYear(), new Date(first * 1000).getUTCMonth(), 1));
    const end = monthKey(now);
    for (;;) {
      const key = cursor.toISOString().slice(0, 7);
      perMonth.push({ month: key, ...(byMonth.get(key) ?? { posts: 0, words: 0 }) });
      if (key >= end) break;
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
  }

  return {
    posts: rows.length,
    totalWords,
    wordsPerPost: rows.length ? Math.round(totalWords / rows.length) : 0,
    perMonth,
    streaks: streaksFrom(rows.map((row) => row.publishedAt), now),
  };
}

export interface StorageStats {
  bytes: number;
  /** By table, with its indexes counted in it, largest first. */
  tables: { name: string; bytes: number }[];
}

/**
 * §2.2: "measure before optimising further". From SQLite's own `dbstat`, which counts
 * the pages each table and index actually occupies — not a row count, which says
 * nothing about a table of large html.
 */
export function storageStats(sqlite: BetterSqlite3.Database, limit = 8): StorageStats {
  const pageSize = (sqlite.pragma('page_size', { simple: true }) as number) ?? 4096;
  const pageCount = (sqlite.pragma('page_count', { simple: true }) as number) ?? 0;
  const tables = sqlite
    .prepare(
      `SELECT coalesce(m.tbl_name, d.name) AS name, sum(d.pgsize) AS bytes
         FROM dbstat d LEFT JOIN sqlite_schema m ON m.name = d.name
        GROUP BY coalesce(m.tbl_name, d.name)
        ORDER BY bytes DESC
        LIMIT ?`,
    )
    .all(limit) as { name: string; bytes: number }[];
  return { bytes: pageSize * pageCount, tables };
}
