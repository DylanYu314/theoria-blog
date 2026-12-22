import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { savePost } from '../src/db/queries/publish';
import { listAdminPosts } from '../src/db/queries/posts';
import { renderPost } from '../src/render/publish';
import type { Db } from '../src/db/client';
import type { PostStatus } from '../src/db/queries/publish';

/**
 * ⭐ Issue #82. At 52 posts /admin/posts was 6.7 screens with no filter and no
 * search. These run against a REAL database, because the search half is FTS5
 * and a mocked index proves nothing about the one that ships.
 */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;

const docFor = (body: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: body }] }],
});

async function seed(slug: string, title: string, status: PostStatus, body = 'Ordinary body text.') {
  const rendered = await renderPost(docFor(body));
  return savePost(db, {
    slug, locale: 'en', title, summary: `About ${title}`,
    docJson: docFor(body), status, rendered, now: 1000,
    ...(status === 'scheduled' ? { scheduledFor: 2_000_000_000 } : {}), // #318: a scheduled post needs a time
  });
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-filter-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);

  await seed('passkeys-1', 'Passkeys, part 1: what WebAuthn is doing', 'published');
  await seed('passkeys-3', 'Passkeys, part 3: recovery codes', 'draft');
  await seed('wal-mode', 'Notes on SQLite: WAL mode', 'published');
  await seed('seo', 'SEO without becoming a different person', 'scheduled');
  await seed('old-post', 'An old post I no longer stand behind', 'archived');
  await seed('litestream', 'Litestream to R2', 'published', 'Replication to object storage.');
});

afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('the counts', () => {
  it('⛔ the control - they are non-zero and cover every status', () => {
    // Without this, "all excludes archived" passes on a corpus with no posts.
    const { counts } = listAdminPosts(db);
    expect(counts.draft).toBe(1);
    expect(counts.published).toBe(3);
    expect(counts.scheduled).toBe(1);
    expect(counts.archived).toBe(1);
  });

  it('⭐ "all" excludes archived, and the numbers add up', () => {
    const { counts } = listAdminPosts(db);
    expect(counts.all).toBe(counts.draft + counts.published + counts.scheduled);
    expect(counts.all + counts.archived).toBe(6);
    // ⛔ And archived is non-zero, or "all excludes archived" means nothing.
    expect(counts.archived).toBeGreaterThan(0);
  });

  it('counts do not move when a filter is applied', () => {
    // They are how I decide which filter to click next.
    const unfiltered = listAdminPosts(db).counts;
    expect(listAdminPosts(db, { status: 'draft' }).counts).toEqual(unfiltered);
    expect(listAdminPosts(db, { query: 'passkeys' }).counts).toEqual(unfiltered);
  });
});

describe('the status filter', () => {
  it('⛔ the default view hides archived posts', () => {
    const slugs = listAdminPosts(db).items.map((p) => p.slug);
    expect(slugs).not.toContain('old-post');
    // The control: it is still reachable, or archiving would be losing it.
    expect(listAdminPosts(db, { status: 'archived' }).items.map((p) => p.slug)).toEqual([
      'old-post',
    ]);
  });

  it('each filter returns only that status', () => {
    for (const status of ['draft', 'published', 'scheduled', 'archived'] as const) {
      const items = listAdminPosts(db, { status }).items;
      expect(items.length, `no posts for ${status}`).toBeGreaterThan(0);
      for (const item of items) expect(item.status).toBe(status);
    }
  });
});

describe('search', () => {
  it('⭐ finds a DRAFT by title - the case the whole feature exists for', () => {
    const slugs = listAdminPosts(db, { query: 'recovery' }).items.map((p) => p.slug);
    expect(slugs).toContain('passkeys-3');
  });

  it('finds by a word in the body, not just the title', () => {
    const slugs = listAdminPosts(db, { query: 'replication' }).items.map((p) => p.slug);
    expect(slugs).toContain('litestream');
  });

  it('⭐ a prefix finds the post, so typing works', () => {
    const slugs = listAdminPosts(db, { query: 'passk' }).items.map((p) => p.slug);
    expect(slugs).toContain('passkeys-1');
    expect(slugs).toContain('passkeys-3');
  });

  it('⛔ THE CONTROL - a term matching nothing returns nothing', () => {
    const result = listAdminPosts(db, { query: 'zzzznotarealword' });
    expect(result.items).toEqual([]);
    expect(result.queryUnusable).toBe(false);
  });

  /**
   * ⛔ THE CONTROL THE ONE ABOVE IS NOT.
   *
   * I assumed "a term matching nothing returns nothing" proved search filters.
   * It does not: listAdminPosts short-circuits to [] the moment FTS returns no
   * ids, so that assertion passes even if the filtering step is deleted
   * outright. Proved by breaking it - dropping the filter left that test green.
   *
   * So this asserts the other half: a term matching SOMETHING excludes
   * everything else.
   */
  it('⛔ a term matching something excludes everything else', () => {
    const all = listAdminPosts(db).items.length;
    const result = listAdminPosts(db, { query: 'recovery' });

    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items.length, 'search returned the whole corpus').toBeLessThan(all);

    const slugs = result.items.map((p) => p.slug);
    expect(slugs).toContain('passkeys-3');
    expect(slugs, 'a post with no match was returned').not.toContain('wal-mode');
    expect(slugs).not.toContain('seo');
  });

  it('search and status filter apply together', () => {
    const drafts = listAdminPosts(db, { query: 'passkeys', status: 'draft' }).items;
    expect(drafts.map((p) => p.slug)).toEqual(['passkeys-3']);
  });

  it('⛔ search does not reach archived posts from the default view', () => {
    const slugs = listAdminPosts(db, { query: 'old' }).items.map((p) => p.slug);
    expect(slugs).not.toContain('old-post');
    // The control: it IS found when archived is the chosen filter.
    expect(
      listAdminPosts(db, { query: 'old', status: 'archived' }).items.map((p) => p.slug),
    ).toContain('old-post');
  });

  it('reports an unusable query rather than silently listing everything', () => {
    const result = listAdminPosts(db, { query: '***' });
    expect(result.queryUnusable).toBe(true);
    expect(result.items).toEqual([]);
  });

  it('an empty query is not a search - it lists the default view', () => {
    expect(listAdminPosts(db, { query: '   ' }).items.length).toBe(5);
  });

  it('⛔ hostile input does not throw and does not match everything', () => {
    for (const q of ['pass"keys', 'passkeys AND recovery', 'NEAR(a b, 2)', '^x', 'a*b*']) {
      const result = listAdminPosts(db, { query: q });
      expect(result.items.length, `${q} matched the whole corpus`).toBeLessThan(5);
    }
  });
});
