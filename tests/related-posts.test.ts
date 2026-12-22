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
import { RELATED_LIMIT, relatedPosts } from '../src/db/queries/tags';
import { parseTags } from '../src/lib/taxonomy-slug';
import { renderPost } from '../src/render/publish';

/** ⭐ #243. Related posts, from the reverse post_tags index. */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-related-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
});

afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Words.' }] }] };
let clock = 1_800_000_000;

/** Saved in call order, so a LATER call is a NEWER post. */
async function post(slug: string, tags: string[], status: PostStatus = 'published') {
  const parsed = parseTags(tags);
  if ('error' in parsed) throw new Error(parsed.error);
  return savePost(db, {
    slug,
    locale: 'en',
    title: slug,
    docJson: DOC,
    status,
    tags: parsed.tags,
    rendered: await renderPost(DOC),
    now: (clock += 3600),
  });
}

const slugs = (postId: string) => relatedPosts(db, postId).map((p) => p.slug);

describe('related posts', () => {
  /**
   * ⛔ THE RANKING MUST BE ABLE TO FAIL. The post sharing TWO tags is the OLDER
   * one, so a query that secretly sorted by date puts them the other way round.
   */
  it('more shared tags first, even when that post is older', async () => {
    const me = await post('me', ['SQLite', 'Search', 'Rust']);
    await post('shares-two-older', ['SQLite', 'Search']);
    await post('shares-one-newer', ['Rust']);
    expect(slugs(me.id)).toEqual(['shares-two-older', 'shares-one-newer']);
  });

  it('a tie on shared tags goes to the newer post', async () => {
    const me = await post('me', ['SQLite']);
    await post('older', ['SQLite']);
    await post('newer', ['SQLite']);
    expect(slugs(me.id)).toEqual(['newer', 'older']);
  });

  it('never the post itself', async () => {
    const me = await post('me', ['SQLite']);
    await post('other', ['SQLite']);
    expect(slugs(me.id)).not.toContain('me');
  });

  /** ⛔ Both directions in one fixture: the draft shares MORE than the published one. */
  it('never a draft or an archived post, however much it shares', async () => {
    const me = await post('me', ['SQLite', 'Search']);
    await post('draft-shares-both', ['SQLite', 'Search'], 'draft');
    const archived = await post('archived-shares-both', ['SQLite', 'Search']);
    sqlite.prepare("UPDATE posts SET status = 'archived' WHERE id = ?").run(archived.id);
    await post('published-shares-one', ['SQLite']);
    expect(slugs(me.id)).toEqual(['published-shares-one']);
  });

  it(`at most ${RELATED_LIMIT}`, async () => {
    const me = await post('me', ['SQLite']);
    for (let i = 0; i < RELATED_LIMIT + 2; i++) await post(`other-${i}`, ['SQLite']);
    expect(slugs(me.id)).toHaveLength(RELATED_LIMIT);
  });

  /**
   * ⛔ An EMPTY result is the easiest thing to get right for the wrong reason.
   * Each empty case has a sibling, in the same database, that is NOT empty —
   * so the emptiness comes from the rule, not from a query that finds nothing.
   */
  it('a post with no tags gets nothing — while its tagged neighbours do get each other', async () => {
    const untagged = await post('untagged', []);
    const a = await post('a', ['SQLite']);
    await post('b', ['SQLite']);
    expect(slugs(untagged.id)).toEqual([]);
    expect(slugs(a.id)).toEqual(['b']);
  });

  it('a post whose tags nobody else uses gets nothing — not three random posts', async () => {
    const lonely = await post('lonely', ['Only me']);
    const a = await post('a', ['SQLite']);
    await post('b', ['SQLite']);
    expect(slugs(lonely.id)).toEqual([]);
    expect(slugs(a.id)).toEqual(['b']);
  });

  it('carries what the list needs to render', async () => {
    const me = await post('me', ['SQLite']);
    await post('other', ['SQLite']);
    expect(relatedPosts(db, me.id)[0]).toMatchObject({ slug: 'other', title: 'other' });
  });
});
