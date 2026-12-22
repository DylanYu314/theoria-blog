import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../src/db/client';

/**
 * ⭐ #306. The bulk ACTION, against a real migrated database: what the public pages list
 * afterwards, and what the edge is told to forget.
 *
 * ⛔ Every test has a post that was NOT ticked, because "it changed something" and "it
 * changed the right things" are the same green without one.
 */

const state = vi.hoisted(() => ({ db: undefined as Db | undefined, purged: [] as string[], admin: true }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('@/auth/requireAdmin', () => ({
  NotAuthorisedError: class extends Error {},
  requireAdmin: async () => {
    if (!state.admin) throw new Error('not signed in');
  },
}));
vi.mock('@/lib/cloudflare', () => ({
  purgeCloudflare: async (urls: string[]) => {
    state.purged.push(...urls);
    return { attempted: urls.length, purged: urls.length, failures: [] };
  },
}));
vi.mock('@/db/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/db/client')>();
  return { ...real, db: () => state.db! };
});

const { createClient, openDatabase } = await import('../src/db/client');
const { applyMigrations } = await import('../src/db/migrate');
const { savePost } = await import('../src/db/queries/publish');
const { getTagPage, tagSlugsFor } = await import('../src/db/queries/tags');
const { categorySlugFor, getCategoryPage } = await import('../src/db/queries/categories');
const { createFolder, getFolderForEdit } = await import('../src/db/queries/folders');
const { listAdminPosts } = await import('../src/db/queries/posts');
const { parseTags, parseCategory } = await import('../src/lib/taxonomy-slug');
const { renderPost } = await import('../src/render/publish');
const { bulkEditAction } = await import('../src/app/(admin)/admin/(signed-in)/posts/bulk-actions');

let dir: string;
let sqlite: BetterSqlite3.Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-bulk-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  state.db = createClient(path);
  state.purged = [];
  state.admin = true;
});
afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Words.' }] }] };
let clock = 1_790_000_000;
async function post(slug: string, tags: string[] = ['Maths'], category = 'Life', status: 'published' | 'draft' = 'published') {
  const t = parseTags(tags);
  const c = parseCategory(category);
  if ('error' in t || 'error' in c) throw new Error('fixture');
  const rendered = await renderPost(DOC);
  return savePost(state.db!, { slug, locale: 'en', title: slug, docJson: DOC, status, rendered, tags: t.tags, category: c.category, now: (clock += 100) }).id;
}
const onTag = (slug: string) => getTagPage(state.db!, slug)?.posts.map((p) => p.slug).sort() ?? null;
const onCategory = (slug: string) => getCategoryPage(state.db!, slug)?.posts.map((p) => p.slug).sort() ?? null;
const purgedPaths = () => state.purged.map((url) => url.replace('https://blog.yoursite.example', ''));
const updatedAt = (id: string) => (sqlite.prepare('SELECT updated_at AS u FROM posts WHERE id = ?').get(id) as { u: number }).u;

describe('changing the ticked posts, and only those', () => {
  it('adds tags beside the ones already there', async () => {
    const [a, b] = [await post('a'), await post('b', [])];
    const untouched = await post('c');
    expect(await bulkEditAction({ ids: [a, b], operation: 'add-tags', value: 'Rust, 数学' })).toEqual({
      ok: true, changed: 2, unchanged: 0, purgeFailures: [],
    });
    expect(onTag('rust')).toEqual(['a', 'b']);
    expect(tagSlugsFor(state.db!, a)).toEqual(['maths', 'rust', '数学'].sort());
    expect(tagSlugsFor(state.db!, untouched)).toEqual(['maths']);
    // ⛔ Every page the change shows on, in the form the edge caches it — and not the other post.
    expect(purgedPaths()).toEqual(expect.arrayContaining(['/tags/rust', '/tags/%E6%95%B0%E5%AD%A6', '/tags/maths', '/tags', '/posts/a', '/posts/b']));
    expect(purgedPaths()).not.toContain('/posts/c');
  });

  it('⛔ removes a tag, and purges the page the posts have LEFT', async () => {
    const [a, b] = [await post('a', ['Maths', 'Rust']), await post('b')];
    await post('c');
    await bulkEditAction({ ids: [a, b], operation: 'remove-tags', value: 'maths' });
    expect(onTag('maths')).toEqual(['c']);
    expect(onTag('rust')).toEqual(['a']);
    expect(purgedPaths()).toContain('/tags/maths');
  });

  it('⛔ moves posts between categories and purges both pages; empty clears it', async () => {
    const [a, b] = [await post('a'), await post('b')];
    await post('c');
    await bulkEditAction({ ids: [a, b], operation: 'category', value: 'Engineering' });
    expect(onCategory('engineering')).toEqual(['a', 'b']);
    expect(onCategory('life')).toEqual(['c']);
    expect(purgedPaths()).toEqual(expect.arrayContaining(['/categories/life', '/categories/engineering', '/categories']));

    await bulkEditAction({ ids: [a], operation: 'category', value: '  ' });
    expect(categorySlugFor(state.db!, a)).toBeNull();
    expect(categorySlugFor(state.db!, b)).toBe('engineering');
  });

  it('⛔ adds to the END of a folder, in list order, and one already in it does not move', async () => {
    const [a, b, c] = [await post('a'), await post('b'), await post('c')];
    const made = createFolder(state.db!, { name: 'Start here' });
    if (!made.ok) throw new Error(made.error);
    await bulkEditAction({ ids: [b], operation: 'add-to-folder', value: made.id });
    state.purged = [];
    expect(await bulkEditAction({ ids: [c, b, a], operation: 'add-to-folder', value: made.id })).toMatchObject({ changed: 2, unchanged: 1 });
    expect(getFolderForEdit(state.db!, made.id)!.posts.map((p) => p.slug)).toEqual(['b', 'c', 'a']);
    expect(purgedPaths()).toEqual(expect.arrayContaining(['/folders/start-here', '/folders', '/posts/a', '/posts/c']));
    expect(purgedPaths()).not.toContain('/posts/b');
  });
});

describe('what it must not do', () => {
  /** ⛔ The editor offers an autosave only when it is newer than updated_at. */
  it('⛔ leaves updated_at alone, so unsaved work is still offered back', async () => {
    const a = await post('a');
    const before = updatedAt(a);
    await bulkEditAction({ ids: [a], operation: 'add-tags', value: 'Rust' });
    expect(tagSlugsFor(state.db!, a)).toContain('rust');
    expect(updatedAt(a)).toBe(before);
  });

  it('⛔ one post over the tag limit changes NONE of them, and is named', async () => {
    const a = await post('a');
    const full = await post('full', Array.from({ length: 12 }, (_, i) => `t${i}`));
    const result = await bulkEditAction({ ids: [a, full], operation: 'add-tags', value: 'Rust' });
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/nothing was changed: \/full would have 13 tags/) });
    expect(tagSlugsFor(state.db!, a)).toEqual(['maths']);
    expect(state.purged).toEqual([]);
  });

  it('a draft changes, and nothing is purged for it', async () => {
    const draft = await post('d', ['Maths'], 'Life', 'draft');
    expect(await bulkEditAction({ ids: [draft], operation: 'add-tags', value: 'Rust' })).toMatchObject({ ok: true, changed: 1 });
    expect(tagSlugsFor(state.db!, draft)).toContain('rust');
    expect(state.purged).toEqual([]);
  });

  it('⛔ signed out, nothing is written', async () => {
    const a = await post('a');
    state.admin = false;
    await expect(bulkEditAction({ ids: [a], operation: 'add-tags', value: 'Rust' })).rejects.toThrow('not signed in');
    expect(tagSlugsFor(state.db!, a)).toEqual(['maths']);
  });

  it.each([
    ['no posts', { ids: [], operation: 'add-tags', value: 'Rust' }, /no posts are ticked/],
    ['a post that has gone', { ids: ['nope'], operation: 'add-tags', value: 'Rust' }, /no longer exists/],
    ['no tag', { ids: ['x'], operation: 'add-tags', value: ' , ' }, /which tag/],
    ['a folder that has gone', { ids: ['REAL'], operation: 'add-to-folder', value: 'nope' }, /folder no longer exists/],
    ['an unknown operation', { ids: ['x'], operation: 'delete', value: 'x' }, /choose what to change/],
  ])('refuses %s, and says why', async (_what, input, why) => {
    const real = await post('a');
    const ids = input.ids.map((id) => (id === 'REAL' ? real : id));
    const result = await bulkEditAction({ ...input, ids } as Parameters<typeof bulkEditAction>[0]);
    expect(result).toEqual({ ok: false, error: expect.stringMatching(why) });
  });
});

describe('the admin list: filtering and sorting', () => {
  // ⚠️ Four orders that all differ, so a sort by the wrong column cannot pass.
  beforeEach(async () => {
    const rows: [string, string[], string, 'published' | 'draft', number, number, number | null][] = [
      // slug, tags, category, status, created, updated, published
      ['part-10', ['Maths', 'Rust'], 'Life', 'published', 10, 400, 300],
      ['part-9', ['Maths'], 'Engineering', 'published', 40, 100, 200],
      ['apples', ['Rust'], 'Life', 'draft', 30, 300, null],
      ['zebra', ['Maths'], 'Life', 'published', 20, 200, 400],
    ];
    for (const [slug, tags, category, status, created, updated, published] of rows) {
      const id = await post(slug, tags, category, status);
      sqlite.prepare('UPDATE posts SET created_at = ?, updated_at = ?, published_at = ? WHERE id = ?').run(created, updated, published, id);
    }
  });
  const list = (options: Parameters<typeof listAdminPosts>[1]) => listAdminPosts(state.db!, options).items.map((p) => p.slug);

  it.each([
    [undefined, ['part-10', 'apples', 'zebra', 'part-9']],
    ['updated', ['part-10', 'apples', 'zebra', 'part-9']],
    ['created', ['part-9', 'apples', 'zebra', 'part-10']],
    // ⛔ The draft has no date, and goes last.
    ['published', ['zebra', 'part-10', 'part-9', 'apples']],
    ['title', ['apples', 'part-9', 'part-10', 'zebra']],
  ] as const)('sort by %s', (sort, expected) => {
    expect(list({ sort })).toEqual(expected);
  });

  it('filters combine: each one narrows what the others left', () => {
    expect(list({ tag: 'maths' })).toEqual(['part-10', 'zebra', 'part-9']);
    expect(list({ category: 'life' })).toEqual(['part-10', 'apples', 'zebra']);
    expect(list({ tag: 'maths', category: 'life' })).toEqual(['part-10', 'zebra']);
    expect(list({ tag: 'rust', category: 'life', status: 'draft' })).toEqual(['apples']);
    expect(list({ tag: 'nothing-has-this' })).toEqual([]);
  });

  it('by folder, and the counts stay those of the whole blog', async () => {
    const made = createFolder(state.db!, { name: 'Start here' });
    if (!made.ok) throw new Error(made.error);
    const zebra = listAdminPosts(state.db!).items.find((p) => p.slug === 'zebra')!.id;
    await bulkEditAction({ ids: [zebra], operation: 'add-to-folder', value: made.id });
    expect(list({ folder: 'start-here' })).toEqual(['zebra']);
    expect(listAdminPosts(state.db!, { folder: 'start-here' }).counts.all).toBe(4);
  });

  it('a search keeps best match first, unless an order was asked for', () => {
    expect(list({ query: 'part', sort: 'title' })).toEqual(['part-9', 'part-10']);
    expect(list({ query: 'part', sort: 'updated' })).toEqual(['part-10', 'part-9']);
  });
});
