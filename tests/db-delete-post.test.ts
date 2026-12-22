import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { savePost, SlugReserved } from '../src/db/queries/publish';
import { listAdminPosts } from '../src/db/queries/posts';
import { deletePostPermanently, deletedSlug } from '../src/db/queries/delete-post';
import { renderPost } from '../src/render/publish';
import type { Db } from '../src/db/client';
import type { PostStatus } from '../src/db/queries/publish';

/**
 * ⭐ Issue #144. Archive was the only way to take a post down, and it is the
 * wrong tool for a post that should never have existed.
 *
 * ⛔ Every test here keeps a SECOND post that must survive. A delete that
 * emptied the whole table would pass a one-post test perfectly, and the queries
 * below are exactly the shape that would not notice.
 */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;

const docFor = (body: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: body }] }],
});

async function seed(slug: string, title: string, status: PostStatus, body: string) {
  const rendered = await renderPost(docFor(body));
  return savePost(db, {
    slug, locale: 'en', title, summary: `About ${title}`,
    docJson: docFor(body), status, rendered, now: 1000,
  });
}

/**
 * ⚠️ Counted through `sqlite`, the raw handle, not through Drizzle: the FTS5
 * tables are virtual and Drizzle cannot model them, so the assertions about
 * post_search have to be raw SQL anyway. Using one idiom for all of them keeps
 * "what the database contains" a single kind of question.
 */
const count = (table: string): number =>
  (sqlite.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c;

let doomed: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-delete-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);

  doomed = (await seed('regrettable', 'A post I regret', 'published', 'Wombats are marsupials.')).id;
  await seed('keeper', 'A post I keep', 'published', 'Echidnas lay eggs.');
});

afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('the control — both posts are really there first', () => {
  it('two posts, two translations, two search rows each', () => {
    expect(count('posts')).toBe(2);
    expect(count('post_translations')).toBe(2);
    expect(count('post_search')).toBe(2);
    expect(count('post_search_cjk')).toBe(2);
    expect(listAdminPosts(db, { query: 'wombats' }).items).toHaveLength(1);
    expect(listAdminPosts(db, { query: 'echidnas' }).items).toHaveLength(1);
  });
});

describe('deleting a post permanently', () => {
  it('takes the post and leaves the other one', () => {
    deletePostPermanently(db, doomed);
    expect(count('posts')).toBe(1);
    const remaining = sqlite.prepare('SELECT slug FROM posts').get() as { slug: string };
    expect(remaining.slug).toBe('keeper');
  });

  /**
   * ⛔ This asserts the cascade HAPPENS. It is not a test of the
   * `foreign_keys = ON` pragma in client.ts, and I originally wrote it as
   * though it were.
   *
   * ⚠️ Commenting that pragma out left this GREEN. The fourth question — is
   * something ELSE also enforcing this? — is what found it: better-sqlite3
   * enables foreign keys itself, before any of our code runs. The pragma is
   * belt and braces, and the comment in client.ts said otherwise until today.
   */
  it('takes its translations and revisions with it', () => {
    deletePostPermanently(db, doomed);
    expect(count('post_translations')).toBe(1);
    expect(count('post_revisions')).toBe(1);
  });

  /**
   * ⛔ THE ONE NOTHING ELSE CLEANS UP. post_search and post_search_cjk are FTS5
   * virtual tables — no foreign keys, no triggers — so the cascade does not
   * reach them. Miss this and a deleted post stays findable forever, pointing
   * at a URL that no longer resolves.
   */
  it('takes its search index rows, which do not cascade', () => {
    deletePostPermanently(db, doomed);
    expect(count('post_search')).toBe(1);
    expect(count('post_search_cjk')).toBe(1);
  });

  /**
   * ⭐ And the same thing again through the query a human actually uses.
   * ⚠️ Both halves: the deleted term finds nothing AND the surviving term still
   * finds its post. An empty result on its own is the easiest control in this
   * repo to get right for the wrong reason.
   */
  it('is not findable by search, while the survivor still is', () => {
    deletePostPermanently(db, doomed);
    expect(listAdminPosts(db, { query: 'wombats' }).items).toHaveLength(0);
    expect(listAdminPosts(db, { query: 'echidnas' }).items).toHaveLength(1);
  });

  it('is gone from the admin list, and the survivor is not', () => {
    deletePostPermanently(db, doomed);
    const slugs = listAdminPosts(db).items.map((p) => p.slug);
    expect(slugs).toEqual(['keeper']);
  });
});

describe('the slug it leaves behind', () => {
  it('is reserved, with what it used to be called', () => {
    deletePostPermanently(db, doomed);
    const reserved = deletedSlug(db, 'regrettable');
    expect(reserved).not.toBeNull();
    expect(reserved?.title).toBe('A post I regret');
    expect(reserved?.wasPublished).toBe(true);
  });

  /** ⛔ The control: it can say no. Otherwise every slug would look reserved. */
  it('and a slug that was never used is not reserved', () => {
    deletePostPermanently(db, doomed);
    expect(deletedSlug(db, 'keeper')).toBeNull();
    expect(deletedSlug(db, 'never-existed')).toBeNull();
  });

  /**
   * ⚠️ A draft was never at a public address, so 410 would be telling a crawler
   * about a page that never existed. It is still reserved — I may have linked
   * the preview — but it is not "gone".
   */
  it('records a never-published post as never published', async () => {
    const draft = (await seed('unfinished', 'Never finished', 'draft', 'Numbats eat termites.')).id;
    deletePostPermanently(db, draft);
    expect(deletedSlug(db, 'unfinished')?.wasPublished).toBe(false);
  });

  /**
   * ⛔ Published then archived still counts. The URL was public, and that is
   * what a reader's bookmark remembers — archiving does not un-publish history.
   */
  it('records a published-then-archived post as published', () => {
    sqlite.prepare('UPDATE posts SET status = ? WHERE id = ?').run('archived', doomed);
    deletePostPermanently(db, doomed);
    expect(deletedSlug(db, 'regrettable')?.wasPublished).toBe(true);
  });
});

describe('deleting something that is not there', () => {
  it('returns null and changes nothing', () => {
    expect(deletePostPermanently(db, 'no-such-id')).toBeNull();
    expect(count('posts')).toBe(2);
    expect(count('post_search')).toBe(2);
  });
});

/**
 * ⛔ The reservation is enforced inside savePost's transaction, not in the
 * action that calls it — so every caller gets it, and so it can be driven from
 * a test at all. `performPublish` reaches for the module-level `db()` and has no
 * seam; a rule written there would have shipped with nothing exercising it.
 */
describe('a reserved slug cannot be taken again', () => {
  it('refuses a new post on the deleted slug', async () => {
    deletePostPermanently(db, doomed);
    const rendered = await renderPost(docFor('Something else entirely.'));
    expect(() =>
      savePost(db, {
        slug: 'regrettable', locale: 'en', title: 'Different post', summary: '',
        docJson: docFor('Something else entirely.'), status: 'draft', rendered, now: 2000,
      }),
    ).toThrow(SlugReserved);
  });

  /**
   * ⛔ The other direction, and the one that would lock me out of my own blog if
   * it were wrong: every OTHER slug still works. A rule that refused everything
   * would pass the test above perfectly.
   */
  it('and every other slug still works', async () => {
    deletePostPermanently(db, doomed);
    const rendered = await renderPost(docFor('Fine.'));
    const saved = savePost(db, {
      slug: 'something-new', locale: 'en', title: 'Something new', summary: '',
      docJson: docFor('Fine.'), status: 'draft', rendered, now: 2000,
    });
    expect(saved.slug).toBe('something-new');
  });

  /**
   * ⚠️ Editing an existing post must not be refused. The post keeps its own
   * slug across a save, and a check that looked only at "is this slug reserved"
   * without asking "is it already mine" would make every edit of every post
   * fail the moment any post was ever deleted.
   */
  it('and editing an untouched post keeps working', async () => {
    deletePostPermanently(db, doomed);
    const rendered = await renderPost(docFor('Echidnas lay eggs, still.'));
    const existing = sqlite.prepare("SELECT id FROM posts WHERE slug = 'keeper'").get() as { id: string };
    const saved = savePost(db, {
      id: existing.id, slug: 'keeper', locale: 'en', title: 'A post I keep', summary: '',
      docJson: docFor('Echidnas lay eggs, still.'), status: 'published', rendered, now: 2000,
    });
    expect(saved.slug).toBe('keeper');
    expect(saved.created).toBe(false);
  });
});
