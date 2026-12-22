import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { savePost } from '../src/db/queries/publish';
import { listPublishedPosts, listPostsForFeed, getPostForEdit } from '../src/db/queries/posts';
import { renderPost } from '../src/render/publish';
import type { Db } from '../src/db/client';

/**
 * ⭐ Issue #212. `pinned` has been a column since migration 0000, the home page has
 * sorted `desc(posts.pinned), desc(posts.publishedAt)` for just as long, and
 * NOTHING EVER WROTE IT. So the sort has only ever run with every row false, which
 * is indistinguishable from the sort not being there.
 *
 * ⛔ That is why the fixture below pins a post that is NOT the newest. With a
 * pinned post that is already first by date, every assertion here passes with
 * `desc(posts.pinned)` deleted — which is exactly how this shipped unnoticed.
 *
 * ⚠️ The feed is chronological ON PURPOSE. The comment in db/queries/posts.ts says
 * why: *a pinned old post arriving at the top of somebody's reader is wrong*. So
 * "pinning works" must not become true in both places, and that is asserted here
 * rather than hoped about.
 */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;

const docFor = (title: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: `The body of ${title}.` }] }],
});

/** `now` becomes published_at, so it is how the fixture controls date order. */
async function seed(
  slug: string,
  title: string,
  now: number,
  pinned?: boolean,
): Promise<{ id: string }> {
  const rendered = await renderPost(docFor(title));
  return savePost(db, {
    slug,
    locale: 'en',
    title,
    summary: `A summary of ${title}`,
    docJson: docFor(title),
    status: 'published',
    rendered,
    now,
    ...(pinned === undefined ? {} : { pinned }),
  });
}

/** Re-saves an existing post, optionally saying something about `pinned`. */
async function resave(id: string, slug: string, title: string, pinned?: boolean): Promise<void> {
  const rendered = await renderPost(docFor(title));
  savePost(db, {
    id,
    slug,
    locale: 'en',
    title,
    summary: `A summary of ${title}`,
    docJson: docFor(title),
    status: 'published',
    rendered,
    now: 9999,
    ...(pinned === undefined ? {} : { pinned }),
  });
}

const titles = () => listPublishedPosts(db).map((post) => post.title);
const feedTitles = () => listPostsForFeed(db).map((post) => post.title);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-pin-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
});

afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('pinning a post to the top of the home page (#212)', () => {
  /**
   * ⛔ THE PREMISE. Every assertion below is about an ORDER, so the baseline order
   * has to be established first — otherwise "the pinned one is first" could be true
   * because the fixture's dates happen to put it there.
   */
  it('⛔ the control: with nothing pinned, newest comes first', async () => {
    await seed('oldest', 'Oldest', 1000);
    await seed('middle', 'Middle', 2000);
    await seed('newest', 'Newest', 3000);

    expect(titles()).toEqual(['Newest', 'Middle', 'Oldest']);
  });

  /**
   * ⛔ THE ONE THAT MATTERS, and the fixture is the whole test: 'Oldest' is last by
   * date, so it can only reach the front through `desc(posts.pinned)`.
   */
  it('⛔ a pinned OLDER post comes first', async () => {
    await seed('oldest', 'Oldest', 1000, true);
    await seed('middle', 'Middle', 2000);
    await seed('newest', 'Newest', 3000);

    expect(titles()).toEqual(['Oldest', 'Newest', 'Middle']);
  });

  /** ⛔ BOTH DIRECTIONS. A toggle that pins everything would pass the test above. */
  it('⛔ unpinning puts it back where its date says', async () => {
    const oldest = await seed('oldest', 'Oldest', 1000, true);
    await seed('middle', 'Middle', 2000);
    await seed('newest', 'Newest', 3000);
    expect(titles()[0]).toBe('Oldest');

    await resave(oldest.id, 'oldest', 'Oldest', false);

    expect(titles()).toEqual(['Newest', 'Middle', 'Oldest']);
  });

  /**
   * ⛔ Every caller written before #212 omits `pinned`. If an omitted field meant
   * false, editing a pinned post through any of them would silently unpin it — and
   * nothing would say so, because the post is still there and still published.
   */
  it('⛔ an edit that says nothing about pinning does not unpin', async () => {
    const oldest = await seed('oldest', 'Oldest', 1000, true);
    await seed('newest', 'Newest', 3000);
    expect(titles()[0]).toBe('Oldest');

    // No `pinned` key at all, the way savePost was called everywhere until today.
    await resave(oldest.id, 'oldest', 'Oldest, retitled');

    expect(titles()[0]).toBe('Oldest, retitled');
  });

  /** ⭐ And the same field has to survive the round trip into the editor. */
  it('reopening a pinned post reports it as pinned', async () => {
    const pinned = await seed('pinned-post', 'Pinned', 1000, true);
    const plain = await seed('plain-post', 'Plain', 2000);

    expect(getPostForEdit(db, pinned.id)?.pinned).toBe(true);
    // ⛔ Both directions, or `pinned: true` hard-coded would pass.
    expect(getPostForEdit(db, plain.id)?.pinned).toBe(false);
  });
});

describe('⛔ the feeds stay in date order', () => {
  /**
   * ⛔ This is the regression somebody will introduce while making #212 work, and
   * the reason it is a separate describe: `listPostsForFeed` deliberately does NOT
   * sort by pinned, and the comment saying why is in the source. A feed reader shows
   * new items; an old post jumping to the top of it is wrong.
   */
  it('a pinned old post is still last in the feed', async () => {
    await seed('oldest', 'Oldest', 1000, true);
    await seed('middle', 'Middle', 2000);
    await seed('newest', 'Newest', 3000);

    // ⭐ The control, in the same test: the home page DOES move it. So this is
    // asserting a difference between two orders, not just an order.
    expect(titles()[0]).toBe('Oldest');
    expect(feedTitles()).toEqual(['Newest', 'Middle', 'Oldest']);
  });
});
