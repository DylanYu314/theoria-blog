import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { savePost } from '../src/db/queries/publish';
import { getPostForEdit, listAllPosts, getPublishedPost, listPublishedPosts } from '../src/db/queries/posts';
import { renderPost } from '../src/render/publish';
import { posts } from '../src/db/schema';
import type { Db } from '../src/db/client';
import type { PostStatus } from '../src/db/queries/publish';

/**
 * ⛔ Issue #66. A draft was saved correctly, replicated to R2, and invisible,
 * because no page listed it. The mechanism was right and the route to it did
 * not exist - the third time that has happened in this project.
 *
 * So the assertions here are about REACHABILITY, not about storage. Storage was
 * never the problem.
 */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;

const docFor = (title: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: `Body of ${title}.` }] }],
});

async function seed(slug: string, title: string, status: PostStatus, now = 1000) {
  const rendered = await renderPost(docFor(title));
  return savePost(db, {
    slug, locale: 'en', title, summary: `Summary of ${title}`,
    docJson: docFor(title), status, rendered, now,
    // ⭐ #318: a scheduled post needs a time, and savePost now refuses one without.
    ...(status === 'scheduled' ? { scheduledFor: now + 86_400 } : {}),
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-admin-posts-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
});

afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

describe('listAllPosts', () => {
  it('⛔ shows a DRAFT - the whole reason this exists', async () => {
    await seed('a-draft', 'A draft', 'draft');
    const items = listAllPosts(db);
    expect(items).toHaveLength(1);
    expect(items[0]!.status).toBe('draft');
  });

  it('shows every status together', async () => {
    await seed('d', 'Draft', 'draft', 1000);
    await seed('p', 'Published', 'published', 2000);
    await seed('a', 'Archived', 'archived', 3000);

    expect(listAllPosts(db).map((p) => p.status).sort()).toEqual(['archived', 'draft', 'published']);
  });

  /**
   * ⭐ THE ASSERTION THAT WOULD HAVE CAUGHT THE ORIGINAL BUG.
   *
   * Every status a post can have must be reachable from the admin list. A
   * status value with no page that shows it is a post I cannot get back to -
   * which is exactly what "save as draft" was.
   */
  it('⛔ every status the schema allows is reachable', async () => {
    const statuses = posts.status.enumValues;
    expect(statuses.length).toBeGreaterThanOrEqual(4);

    let at = 1000;
    for (const status of statuses) {
      await seed(`slug-${status}`, `Post ${status}`, status, (at += 100));
    }

    const listed = new Set(listAllPosts(db).map((p) => p.status));
    for (const status of statuses) {
      expect(listed.has(status), `status "${status}" is not reachable from /admin/posts`).toBe(true);
    }
  });

  it('puts the most recently edited first, not the most recently published', async () => {
    // ⚠️ A draft has no publishedAt. Ordering by it would sort every draft to
    // the same place regardless of when I last touched it.
    await seed('old-draft', 'Old draft', 'draft', 1000);
    await seed('new-draft', 'New draft', 'draft', 5000);
    expect(listAllPosts(db).map((p) => p.slug)).toEqual(['new-draft', 'old-draft']);
  });

  it('is empty on a new site', () => {
    expect(listAllPosts(db)).toEqual([]);
  });

  it('⛔ and the PUBLIC list still hides everything but published', async () => {
    // The control. listAllPosts showing drafts must not have loosened the
    // public query, which is the whole security model of the reader side.
    await seed('d', 'Draft', 'draft', 1000);
    await seed('p', 'Published', 'published', 2000);

    expect(listAllPosts(db)).toHaveLength(2);
    expect(listPublishedPosts(db).map((p) => p.slug)).toEqual(['p']);
    expect(getPublishedPost(db, 'd')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Opening one again
// ---------------------------------------------------------------------------

describe('getPostForEdit', () => {
  it('⛔ opens a draft, which is the thing that could not be reopened', async () => {
    const created = await seed('a-draft', 'A draft', 'draft');
    const post = getPostForEdit(db, created.id);

    expect(post).not.toBeNull();
    expect(post!.status).toBe('draft');
    expect(post!.title).toBe('A draft');
  });

  it('returns the document, parseable, and matching what was saved', async () => {
    const created = await seed('a-draft', 'A draft', 'draft');
    const post = getPostForEdit(db, created.id)!;
    expect(() => JSON.parse(post.docJson)).not.toThrow();
    expect(JSON.parse(post.docJson)).toEqual(docFor('A draft'));
  });

  it('opens an archived post too, so it can be restored', async () => {
    const created = await seed('gone', 'Gone', 'archived');
    expect(getPostForEdit(db, created.id)!.status).toBe('archived');
  });

  it('returns null for an id that does not exist', () => {
    expect(getPostForEdit(db, 'no-such-post')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Editing updates rather than duplicating
// ---------------------------------------------------------------------------

describe('editing an existing post', () => {
  it('updates in place and keeps the id', async () => {
    const created = await seed('a-post', 'Before', 'draft');
    const changed = { ...docFor('After'), content: [...docFor('After').content] };
    const rendered = await renderPost(changed);

    savePost(db, {
      id: created.id, slug: 'a-post', locale: 'en', title: 'After',
      docJson: changed, status: 'published', rendered,
    });

    const all = listAllPosts(db);
    expect(all).toHaveLength(1);
    expect(all[0]!.id).toBe(created.id);
    expect(all[0]!.title).toBe('After');
    expect(all[0]!.status).toBe('published');
  });

  it('⚠️ keeps the slug, so links to a published post do not break', async () => {
    const created = await seed('the-original-slug', 'Renamed later', 'published');
    const rendered = await renderPost(docFor('Renamed later'));

    savePost(db, {
      id: created.id, slug: 'the-original-slug', locale: 'en',
      title: 'A completely different title', docJson: docFor('Renamed later'),
      status: 'published', rendered,
    });

    expect(getPublishedPost(db, 'the-original-slug')).not.toBeNull();
  });

  it('⛔ unpublishing makes it 404 to readers again', async () => {
    const created = await seed('was-public', 'Was public', 'published');
    expect(getPublishedPost(db, 'was-public')).not.toBeNull();

    sqlite.prepare("UPDATE posts SET status = 'archived' WHERE id = ?").run(created.id);

    expect(getPublishedPost(db, 'was-public')).toBeNull();
    // ⛔ And the control: it is still reachable from the admin side, or
    // archiving would be the same as losing it.
    expect(getPostForEdit(db, created.id)!.status).toBe('archived');
  });
});

// ---------------------------------------------------------------------------
// Issue #83 - the list must CARRY the scheduled date, not just format it
// ---------------------------------------------------------------------------

/**
 * ⛔ Why this lives here and not beside the formatter tests.
 *
 * `postMetaLine()` is tested against a literal fixture, so it would keep
 * passing if `scheduledFor` were dropped from listAllPosts entirely - which is
 * exactly the bug #83 reported: the field was never selected, so the page could
 * not have shown it however well the formatting worked.
 *
 * ⭐ Assert where the value is USED, not where it is declared.
 */
describe('listAllPosts carries the scheduled date', () => {
  it('surfaces scheduled_for for a scheduled post', async () => {
    const created = await seed('going-out', 'Going out', 'draft');
    sqlite
      .prepare("UPDATE posts SET status = 'scheduled', scheduled_for = ? WHERE id = ?")
      .run(1_760_000_000, created.id);

    const item = listAllPosts(db).find((p) => p.id === created.id)!;
    expect(item.status).toBe('scheduled');
    expect(item.scheduledFor).toBe(1_760_000_000);
  });

  it('⛔ the control - it is null when nothing set it, not silently absent', () => {
    // A query that dropped the column would report `undefined` here, which is
    // not the same as "this post has no schedule" and must not read as it.
    return seed('no-schedule', 'No schedule', 'draft').then((created) => {
      const item = listAllPosts(db).find((p) => p.id === created.id)!;
      expect(item).toHaveProperty('scheduledFor');
      expect(item.scheduledFor).toBeNull();
    });
  });
});
