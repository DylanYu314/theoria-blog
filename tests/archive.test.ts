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
import { listArchive } from '../src/db/queries/posts';
import type { PostListItem } from '../src/db/queries/posts';
import { HOME_LIMIT, groupByMonth } from '../src/lib/archive';
import { surfacesFor } from '../src/publish/surfaces';
import { renderPost } from '../src/render/publish';

/** ⭐ #244. The archive, so the home page can stop growing forever. */

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const item = (slug: string, publishedAt: number | null, updatedAt = publishedAt ?? 0, pinned = false): PostListItem => ({
  slug, title: slug, summary: null, wordCount: 1, readingSeconds: 60, publishedAt, updatedAt, pinned,
});

describe('groupByMonth', () => {
  it('years and months newest first, posts newest first inside them', () => {
    const years = groupByMonth([
      item('aug', at('2025-08-03T10:00:00Z')),
      item('sep-late', at('2026-09-28T10:00:00Z')),
      item('sep-early', at('2026-09-02T10:00:00Z')),
      item('jan', at('2026-01-15T10:00:00Z')),
    ]);
    expect(years.map((y) => [y.year, y.count])).toEqual([[2026, 3], [2025, 1]]);
    expect(years[0]!.months.map((m) => [m.label, m.posts.map((p) => p.slug)])).toEqual([
      ['September', ['sep-late', 'sep-early']],
      ['January', ['jan']],
    ]);
  });

  /**
   * ⛔ THE FIXTURE THAT CAN TELL THE TWO DATES APART. Published in September,
   * edited in March: grouped by updated_at it would land in March.
   */
  it('groups by when a post was PUBLISHED, not when it was last edited', () => {
    const years = groupByMonth([item('edited-later', at('2026-09-10T10:00:00Z'), at('2027-03-05T10:00:00Z'))]);
    expect(years.map((y) => y.year)).toEqual([2026]);
    expect(years[0]!.months[0]!.label).toBe('September');
  });

  it('a post published at 23:30 UTC on the last day of a month stays in that month', () => {
    const years = groupByMonth([item('late', at('2026-09-30T23:30:00Z'))]);
    expect(years[0]!.months[0]!.key).toBe('2026-09');
  });

  it('a pinned post is NOT moved to the top', () => {
    const years = groupByMonth([item('newer', at('2026-09-20T10:00:00Z')), item('old-pinned', at('2026-09-01T10:00:00Z'), undefined, true)]);
    expect(years[0]!.months[0]!.posts.map((p) => p.slug)).toEqual(['newer', 'old-pinned']);
  });
});

describe('the archive lists published posts only', () => {
  let dir: string;
  let db: Db;
  let sqlite: BetterSqlite3.Database;
  const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Words.' }] }] };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'theoria-archive-'));
    const path = join(dir, 'test.db');
    sqlite = openDatabase(path);
    applyMigrations(sqlite);
    db = createClient(path);
  });
  afterEach(() => {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function save(slug: string, status: PostStatus, now: number, pinned = false) {
    return savePost(db, {
      slug, locale: 'en', title: slug, docJson: DOC, status, pinned, rendered: await renderPost(DOC), now,
      ...(status === 'scheduled' ? { scheduledFor: 2_000_000_000 } : {}), // #318: a scheduled post needs a time
    });
  }

  /** ⛔ Both directions in one database. */
  it('the published post and NOT the draft, scheduled or archived ones beside it', async () => {
    await save('live', 'published', at('2026-09-01T00:00:00Z'));
    await save('draft', 'draft', at('2026-09-02T00:00:00Z'));
    await save('scheduled', 'scheduled', at('2026-09-03T00:00:00Z'));
    const gone = await save('gone', 'published', at('2026-09-04T00:00:00Z'));
    sqlite.prepare("UPDATE posts SET status = 'archived' WHERE id = ?").run(gone.id);
    expect(listArchive(db).map((p) => p.slug)).toEqual(['live']);
  });

  it('by date, with a pinned old post where its date puts it', async () => {
    await save('old-pinned', 'published', at('2026-01-01T00:00:00Z'), true);
    await save('new', 'published', at('2026-09-01T00:00:00Z'));
    expect(listArchive(db).map((p) => p.slug)).toEqual(['new', 'old-pinned']);
  });
});

describe('the home page limit, and the purge', () => {
  it('is a number the measurement chose', () => {
    expect(HOME_LIMIT).toBe(10);
  });

  it('publishing purges the archive, which lists every published post', () => {
    expect(surfacesFor({ slug: 'p', locales: ['en'] }, 'https://blog.yoursite.example')).toContain('https://blog.yoursite.example/archive');
  });
});
