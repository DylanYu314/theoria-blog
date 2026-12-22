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
import { deletePostPermanently } from '../src/db/queries/delete-post';
import { getTagPage, listTagSuggestions, tagSlugsFor, tagsForPost } from '../src/db/queries/tags';
import { parseTags, publishSurfaces } from '../src/publish/perform';
import { renderPost } from '../src/render/publish';

/**
 * ⭐ #217, ADR-0004. Tags against a real, migrated database — the tables have
 * existed since 0000, so this is the first thing that has ever written them.
 */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-tags-'));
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

async function save(slug: string, status: PostStatus, tags?: string[], id?: string) {
  const parsed = tags ? parseTags(tags) : undefined;
  if (parsed && 'error' in parsed) throw new Error(parsed.error);
  return savePost(db, {
    id,
    slug,
    locale: 'en',
    title: `Title of ${slug}`,
    docJson: DOC,
    status,
    tags: parsed?.tags,
    rendered: await renderPost(DOC),
    now: (clock += 60),
  });
}

describe('a tag is its slug (ADR-0004 D1)', () => {
  it('two spellings on two posts are ONE tag, and it keeps the first name', async () => {
    const a = await save('first', 'published', ['Maths']);
    const b = await save('second', 'published', ['maths']);

    expect(tagsForPost(db, a.id)).toEqual([{ slug: 'maths', name: 'Maths' }]);
    expect(tagsForPost(db, b.id)).toEqual([{ slug: 'maths', name: 'Maths' }]);
    expect((sqlite.prepare('SELECT count(*) AS c FROM tags').get() as { c: number }).c).toBe(1);
  });

  /** ⛔ The other direction: different things stay different. */
  it('C, C++ and C# are three tags', async () => {
    const post = await save('langs', 'published', ['C', 'C++', 'C#']);
    expect(tagsForPost(db, post.id).map((t) => t.slug).sort()).toEqual(['c', 'c++', 'c-sharp']);
  });

  it('a tag whose slug needs escaping in a url is stored as written', async () => {
    const post = await save('zh', 'published', ['数学']);
    expect(tagsForPost(db, post.id)).toEqual([{ slug: '数学', name: '数学' }]);
    expect(getTagPage(db, '数学')?.posts.map((p) => p.slug)).toEqual(['zh']);
  });
});

describe('saving replaces the tags, and says what they were (ADR-0004 D6)', () => {
  it('reports before AND after, so a removed tag can be purged', async () => {
    const first = await save('post', 'published', ['Maths', 'Rust']);
    expect(first.tagSlugs).toEqual({ before: [], after: ['maths', 'rust'] });

    const second = await save('post', 'published', ['Rust', 'SQLite'], first.id);
    expect(second.tagSlugs).toEqual({ before: ['maths', 'rust'], after: ['rust', 'sqlite'] });
    expect(tagSlugsFor(db, first.id)).toEqual(['rust', 'sqlite']);
  });

  /** ⛔ Omitting tags is not "no tags" — the API and old callers do not send them. */
  it('a save that sends no tags leaves them alone', async () => {
    const first = await save('post', 'published', ['Maths']);
    const second = await save('post', 'published', undefined, first.id);
    expect(tagSlugsFor(db, first.id)).toEqual(['maths']);
    expect(second.tagSlugs).toEqual({ before: ['maths'], after: ['maths'] });
  });

  it('an empty list does remove them', async () => {
    const first = await save('post', 'published', ['Maths']);
    await save('post', 'published', [], first.id);
    expect(tagSlugsFor(db, first.id)).toEqual([]);
  });
});

describe('what the edge is told to forget', () => {
  const SITE = 'https://blog.yoursite.example';

  it('a removed tag\'s page is purged with the new ones', async () => {
    const first = await save('post', 'published', ['Maths', 'Rust']);
    const second = await save('post', 'published', ['Rust'], first.id);
    const urls = publishSurfaces(second, ['en'], SITE);
    expect(urls).toContain(`${SITE}/tags/maths`);
    expect(urls).toContain(`${SITE}/tags/rust`);
  });

  it('unpublishing purges, because the post leaves the pages it was on', async () => {
    const first = await save('post', 'published', ['Maths']);
    const draft = await save('post', 'draft', ['Maths'], first.id);
    expect(publishSurfaces(draft, ['en'], SITE)).toContain(`${SITE}/tags/maths`);
  });

  /** ⛔ The control: a draft that was never public changes nothing a reader sees. */
  it('saving a draft that was never published purges nothing', async () => {
    const draft = await save('post', 'draft', ['Maths']);
    expect(publishSurfaces(draft, ['en'], SITE)).toEqual([]);
  });
});

describe('a tag page lists published posts only (ADR-0004 D4, D7)', () => {
  /** ⛔ Both directions in ONE fixture: a list that lists everything passes alone. */
  it('lists the published post and NOT the draft beside it', async () => {
    await save('live', 'published', ['Maths']);
    await save('unfinished', 'draft', ['Maths']);
    expect(getTagPage(db, 'maths')?.posts.map((p) => p.slug)).toEqual(['live']);
  });

  it('a tag only drafts carry has no page', async () => {
    await save('unfinished', 'draft', ['Secret plans']);
    expect(getTagPage(db, 'secret-plans')).toBeNull();
  });

  it('a tag only archived posts carry has no page', async () => {
    const post = await save('old', 'published', ['Retired']);
    sqlite.prepare("UPDATE posts SET status = 'archived' WHERE id = ?").run(post.id);
    expect(getTagPage(db, 'retired')).toBeNull();
  });

  /** ⛔ The pair to the two above, or "null" passes for a function that always returns it. */
  it('control: the same tag with one published post HAS a page', async () => {
    await save('unfinished', 'draft', ['Secret plans']);
    await save('announced', 'published', ['Secret plans']);
    expect(getTagPage(db, 'secret-plans')?.tag).toEqual({ slug: 'secret-plans', name: 'Secret plans' });
  });

  it('a tag that never existed has no page', () => {
    expect(getTagPage(db, 'nothing')).toBeNull();
  });

  it('newest first, and a pinned old post does NOT jump the queue', async () => {
    const old = await save('older', 'published', ['Maths']);
    await save('newer', 'published', ['Maths']);
    sqlite.prepare('UPDATE posts SET pinned = 1 WHERE id = ?').run(old.id);
    expect(getTagPage(db, 'maths')?.posts.map((p) => p.slug)).toEqual(['newer', 'older']);
  });
});

describe('suggestions in the form', () => {
  it('most-used first, and a tag nothing carries any more is not offered', async () => {
    await save('a', 'published', ['Rust', 'Maths']);
    await save('b', 'published', ['Maths']);
    const gone = await save('c', 'published', ['Abandoned']);
    await save('c', 'published', [], gone.id);
    expect(listTagSuggestions(db)).toEqual([
      { slug: 'maths', name: 'Maths' },
      { slug: 'rust', name: 'Rust' },
    ]);
  });
});

describe('a permanent delete', () => {
  it('reports the tags it had, read before the cascade removed them', async () => {
    const post = await save('doomed', 'published', ['Maths', 'Rust']);
    expect(deletePostPermanently(db, post.id)?.tagSlugs).toEqual(['maths', 'rust']);
    // ⚠️ The cascade itself, asserted directly. This used to ask getTagPage for
    // null, which is a different rule's job — breaking THAT rule failed this
    // test too, and two tests on one rule hide which one broke.
    expect((sqlite.prepare('SELECT count(*) AS c FROM post_tags').get() as { c: number }).c).toBe(0);
  });
});
