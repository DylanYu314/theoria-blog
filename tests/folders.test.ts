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
import {
  createFolder,
  deleteFolder,
  folderPlace,
  foldersForPost,
  folderSlugsFor,
  getFolderForEdit,
  getFolderPage,
  listAdminFolders,
  listPublicFolders,
  saveFolder,
} from '../src/db/queries/folders';
import { renderPost } from '../src/render/publish';
import { publishSurfaces } from '../src/publish/perform';
import { folderSurfaces } from '../src/publish/surfaces';

/**
 * ⭐ #218, ADR-0004 D3. Folders against a real, migrated database, with the
 * controls the issue wrote down before any of this existed.
 */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-folders-'));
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

/** Each call publishes later than the last, so creation order IS date order. */
async function post(slug: string, status: PostStatus = 'published') {
  const outcome = savePost(db, {
    slug,
    locale: 'en',
    title: `Title of ${slug}`,
    docJson: DOC,
    status,
    rendered: await renderPost(DOC),
    now: (clock += 60),
  });
  return outcome.id;
}

function folder(name: string): string {
  const made = createFolder(db, { name });
  if (!made.ok) throw new Error(made.error);
  return made.id;
}

function fill(id: string, postIds: string[], name = 'Start here') {
  const saved = saveFolder(db, { id, name, description: '', postIds });
  if (!saved.ok) throw new Error(saved.error);
  return saved;
}

const slugs = (id: string) => getFolderForEdit(db, id)!.posts.map((p) => p.slug);

describe('the order is mine, not the dates (the whole feature)', () => {
  /**
   * ⛔ OUT OF DATE ORDER, on purpose. Posts made a, b, c — so a query that
   * sorted by date, either way, reads a,b,c or c,b,a. Mine is b, c, a.
   */
  it('a folder reads in the order I put things in, not the order they were published', async () => {
    const a = await post('a');
    const b = await post('b');
    const c = await post('c');
    const id = folder('Start here');
    fill(id, [b, c, a]);
    expect(getFolderPage(db, 'start-here')?.posts.map((p) => p.slug)).toEqual(['b', 'c', 'a']);
  });

  it('reordering changes what "next" is', async () => {
    const a = await post('a');
    const b = await post('b');
    const c = await post('c');
    const id = folder('Start here');
    fill(id, [b, c, a]);
    expect(folderPlace(db, 'start-here', 'b')?.next?.slug).toBe('c');

    fill(id, [b, a, c]);
    expect(folderPlace(db, 'start-here', 'b')?.next?.slug).toBe('a');
    expect(slugs(id)).toEqual(['b', 'a', 'c']);
  });

  it('inserting in the middle is just a new list — no gaps, nothing collides', async () => {
    const [a, b, c] = [await post('a'), await post('b'), await post('c')];
    const id = folder('Start here');
    fill(id, [a, c]);
    fill(id, [a, b, c]);
    const positions = sqlite
      .prepare('SELECT position FROM folder_posts WHERE folder_id = ? ORDER BY position')
      .all(id)
      .map((r) => (r as { position: number }).position);
    expect(positions).toEqual([0, 1, 2]);
  });
});

describe('a post in two folders (the bug this design invites)', () => {
  it('has a different next in each, and the url decides which', async () => {
    const [a, b, c] = [await post('a'), await post('b'), await post('c')];
    fill(folder('Basics'), [a, b], 'Basics');
    fill(folder('Deep end'), [a, c], 'Deep end');

    expect(folderPlace(db, 'basics', 'a')?.next?.slug).toBe('b');
    expect(folderPlace(db, 'deep-end', 'a')?.next?.slug).toBe('c');
    expect(foldersForPost(db, a).map((f) => f.slug)).toEqual(['basics', 'deep-end']);
  });

  /** ⛔ D3: a `?folder=` naming a folder the post is not in is ignored, not an error. */
  it('a folder the post is not in gives no place, and nor does one that does not exist', async () => {
    const [a, b] = [await post('a'), await post('b')];
    fill(folder('Basics'), [a], 'Basics');
    expect(folderPlace(db, 'basics', 'b')).toBeNull();
    expect(folderPlace(db, 'no-such-folder', 'a')).toBeNull();
    // the control: the same call with a real member does find it
    expect(folderPlace(db, 'basics', 'a')).not.toBeNull();
    void b;
  });
});

describe('an unpublished post in a folder does not leak', () => {
  /**
   * ⛔ Three ways, in one fixture: the title, the position, and the subtler half —
   * a GAP. With a draft at position 2 of 3, a reader must see "2 of 2", not
   * "3 of 3" and not a missing number.
   */
  it('not its title, not its place, and not a gap in the numbering', async () => {
    const first = await post('first');
    const secret = await post('secret-plans', 'draft');
    const last = await post('last');
    const id = folder('Start here');
    fill(id, [first, secret, last]);

    const page = getFolderPage(db, 'start-here')!;
    expect(page.posts.map((p) => p.slug)).toEqual(['first', 'last']);
    expect(JSON.stringify(page)).not.toContain('secret');

    const place = folderPlace(db, 'start-here', 'last')!;
    expect(place).toMatchObject({ position: 2, total: 2, previous: { slug: 'first' }, next: null });
    expect(folderPlace(db, 'start-here', 'first')?.next?.slug).toBe('last');
    expect(folderPlace(db, 'start-here', 'secret-plans')).toBeNull();
  });

  /** The admin side is the opposite on purpose: a draft I cannot see is one I cannot remove. */
  it('the editor DOES show the draft, with its status', async () => {
    const draft = await post('unfinished', 'draft');
    const id = folder('Start here');
    fill(id, [draft]);
    expect(getFolderForEdit(db, id)?.posts).toEqual([
      expect.objectContaining({ slug: 'unfinished', status: 'draft' }),
    ]);
  });
});

describe('a folder page exists only while it lists something (D4)', () => {
  it('a folder of drafts has no page', async () => {
    fill(folder('Start here'), [await post('unfinished', 'draft')]);
    expect(getFolderPage(db, 'start-here')).toBeNull();
    expect(listPublicFolders(db)).toEqual([]);
  });

  it('nor does an empty one', () => {
    folder('Start here');
    expect(getFolderPage(db, 'start-here')).toBeNull();
  });

  it('nor one whose only post was archived', async () => {
    const old = await post('old');
    fill(folder('Start here'), [old]);
    sqlite.prepare("UPDATE posts SET status = 'archived' WHERE id = ?").run(old);
    expect(getFolderPage(db, 'start-here')).toBeNull();
  });

  /** ⛔ The pair to the three above, or a function that always returns null passes them. */
  it('control: the same folder with one published post HAS a page, and is listed', async () => {
    fill(folder('Start here'), [await post('unfinished', 'draft'), await post('live')]);
    expect(getFolderPage(db, 'start-here')?.folder).toMatchObject({ slug: 'start-here', name: 'Start here' });
    expect(listPublicFolders(db)).toEqual([{ slug: 'start-here', name: 'Start here', postCount: 1, description: null }]);
  });
});

describe('deleting', () => {
  it('a post in a folder leaves the folder, and the rest of the order, intact', async () => {
    const [a, b, c] = [await post('a'), await post('b'), await post('c')];
    const id = folder('Start here');
    fill(id, [c, b, a]);
    deletePostPermanently(db, b);
    expect(slugs(id)).toEqual(['c', 'a']);
    expect(folderPlace(db, 'start-here', 'c')?.next?.slug).toBe('a');
  });

  it('a folder deletes the LIST, never the posts in it, and says which pages listed it', async () => {
    const [a, b] = [await post('a'), await post('b', 'draft')];
    const id = folder('Start here');
    fill(id, [a, b]);
    expect(deleteFolder(db, id)).toEqual({ slug: 'start-here', memberSlugs: ['a'] });
    expect((sqlite.prepare('SELECT count(*) AS c FROM posts').get() as { c: number }).c).toBe(2);
    expect((sqlite.prepare('SELECT count(*) AS c FROM folder_posts').get() as { c: number }).c).toBe(0);
    expect(folderSlugsFor(db, a)).toEqual([]);
  });
});

describe('creating, and the url it gets', () => {
  it('the slug follows the tag rule, so 数学 and C++ keep their meaning', () => {
    expect(createFolder(db, { name: '数学 notes' })).toMatchObject({ ok: true, slug: '数学-notes' });
    expect(createFolder(db, { name: 'C++ from zero' })).toMatchObject({ ok: true, slug: 'c++-from-zero' });
  });

  it('two names with one slug are refused, rather than becoming one folder', () => {
    folder('Start here');
    expect(createFolder(db, { name: 'start  HERE' })).toMatchObject({ ok: false });
    expect(listAdminFolders(db)).toHaveLength(1);
  });

  it('a name with no letters is refused', () => {
    expect(createFolder(db, { name: '!!!' })).toMatchObject({ ok: false });
  });

  /** ⛔ D4: the url is public once a post is published in it, and nothing redirects. */
  it('renaming changes the name and NOT the url', async () => {
    const id = folder('Start here');
    fill(id, [await post('a')], 'Begin here');
    expect(getFolderPage(db, 'start-here')?.folder.name).toBe('Begin here');
    expect(getFolderPage(db, 'begin-here')).toBeNull();
  });
});

describe('what a save says changed, for the purge', () => {
  it('the published posts added or removed — not the ones that only moved', async () => {
    const [a, b, c, d] = [await post('a'), await post('b'), await post('c'), await post('d')];
    const id = folder('Start here');
    fill(id, [a, b, c]);
    // b removed, d added, a and c swapped
    expect(fill(id, [c, a, d]).changedPostSlugs).toEqual(['b', 'd']);
  });

  /** ⛔ A draft has no public page to purge; listing it would spend the purge budget on a 404. */
  it('a draft added is not in it', async () => {
    const id = folder('Start here');
    expect(fill(id, [await post('unfinished', 'draft')]).changedPostSlugs).toEqual([]);
  });

  it('a rename touches every published member, because each page shows the name', async () => {
    const [a, b] = [await post('a'), await post('b')];
    const id = folder('Start here');
    fill(id, [a, b]);
    expect(fill(id, [a, b]).changedPostSlugs).toEqual([]);
    expect(fill(id, [a, b], 'Begin here').changedPostSlugs).toEqual(['a', 'b']);
  });

  it('a post that no longer exists is refused, and the order is left as it was', async () => {
    const a = await post('a');
    const id = folder('Start here');
    fill(id, [a]);
    expect(saveFolder(db, { id, name: 'Start here', description: '', postIds: [a, 'gone'] })).toMatchObject({ ok: false });
    expect(slugs(id)).toEqual(['a']);
  });
});

describe('the admin list', () => {
  it('counts every post, and says how many a reader can see', async () => {
    const id = folder('Start here');
    fill(id, [await post('a'), await post('b', 'draft')]);
    folder('Empty one');
    expect(listAdminFolders(db)).toEqual([
      { id: expect.any(String), slug: 'empty-one', name: 'Empty one', postCount: 0, publishedCount: 0 },
      { id, slug: 'start-here', name: 'Start here', postCount: 2, publishedCount: 1 },
    ]);
  });
});

describe('what the edge is told to forget', () => {
  const SITE = 'https://blog.yoursite.example';

  /** ⛔ A post's save changes the folder pages that list it — its title, or whether it is listed. */
  it('publishing a post in a folder purges that folder page and the index', async () => {
    const a = await post('a');
    fill(folder('数学 notes'), [a]);
    const again = savePost(db, {
      id: a,
      slug: 'a',
      locale: 'en',
      title: 'A new title',
      docJson: DOC,
      status: 'published',
      rendered: await renderPost(DOC),
      now: (clock += 60),
    });
    const urls = publishSurfaces(again, ['en'], SITE);
    // ⚠️ Encoded — the url a reader requests, which is the one the edge holds (#262).
    expect(urls).toContain(`${SITE}/folders/%E6%95%B0%E5%AD%A6-notes`);
    expect(urls).toContain(`${SITE}/folders`);
  });

  /** The control: a post in no folder does not spend a purge on the index. */
  it('a post in no folder purges no folder url', async () => {
    const outcome = savePost(db, {
      slug: 'loner',
      locale: 'en',
      title: 'Loner',
      docJson: DOC,
      status: 'published',
      rendered: await renderPost(DOC),
      now: (clock += 60),
    });
    expect(publishSurfaces(outcome, ['en'], SITE).filter((u) => u.includes('/folders'))).toEqual([]);
  });

  it('a folder save purges its page, the index, the archive, and the posts whose membership changed', async () => {
    const [a, b] = [await post('a'), await post('b')];
    const id = folder('Start here');
    fill(id, [a]);
    const saved = fill(id, [b]);
    expect(folderSurfaces({ slug: saved.slug, postSlugs: saved.changedPostSlugs }, SITE)).toEqual([
      `${SITE}/archive`,
      `${SITE}/folders`,
      `${SITE}/folders/start-here`,
      `${SITE}/posts/a`,
      `${SITE}/posts/b`,
    ]);
  });

  /**
   * ⛔ THE ONE THAT MAKES A REORDER CHEAP. No `?folder=` url is ever purged, because
   * the edge never holds one — tests/proxy.test.ts asserts that half. If either
   * half moves, a reorder leaves stale next links for an hour.
   */
  it('a reorder alone purges no post page, and never an in-folder view', async () => {
    const [a, b] = [await post('a'), await post('b')];
    const id = folder('Start here');
    fill(id, [a, b]);
    const saved = fill(id, [b, a]);
    const urls = folderSurfaces({ slug: saved.slug, postSlugs: saved.changedPostSlugs }, SITE);
    expect(urls.filter((u) => u.includes('/posts/'))).toEqual([]);
    expect(urls.some((u) => u.includes('?'))).toBe(false);
  });

  it('a permanent delete reports the folders the post was in, read before the cascade', async () => {
    const a = await post('a');
    fill(folder('Start here'), [a]);
    expect(deletePostPermanently(db, a)?.folderSlugs).toEqual(['start-here']);
  });
});

describe('the seed is awkward enough to judge folders by', () => {
  it('twenty in one folder, in neither date order nor its reverse, with drafts among them', async () => {
    const { seedFolderPlan, TITLES } = await import('../src/db/seed');
    const statuses = TITLES.map(([, status]) => status);
    const [startHere, shared] = seedFolderPlan(statuses);
    expect(startHere!.indices).toHaveLength(20);
    const sorted = [...startHere!.indices].sort((x, y) => x - y);
    expect(startHere!.indices).not.toEqual(sorted);
    expect(startHere!.indices).not.toEqual([...sorted].reverse());
    expect(startHere!.indices.some((i) => statuses[i] === 'draft')).toBe(true);
    // ⛔ a post in two folders, at different positions
    expect(shared!.indices.slice(0, 2)).toEqual([startHere!.indices[1], startHere!.indices[0]]);
  });
});
