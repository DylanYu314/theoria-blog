import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../src/db/client';

/** ⭐ #305, from my test report: a reader had nowhere to see every category or tag. Read off the rendered pages. */

const state = vi.hoisted(() => ({ db: undefined as Db | undefined }));
vi.mock('@/db/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/db/client')>();
  return { ...real, db: () => state.db! };
});

const { createClient, openDatabase } = await import('../src/db/client');
const { applyMigrations } = await import('../src/db/migrate');
const { savePost } = await import('../src/db/queries/publish');
const { renderPost } = await import('../src/render/publish');
const { surfacesFor } = await import('../src/publish/surfaces');
const { default: TagsPage } = await import('../src/app/(public)/tags/page');
const { default: CategoriesPage } = await import('../src/app/(public)/categories/page');
const { default: TagPage } = await import('../src/app/(public)/tags/[slug]/page');
const { default: CategoryPage } = await import('../src/app/(public)/categories/[slug]/page');
const { default: ArchivePage } = await import('../src/app/(public)/archive/page');

let dir: string;
let sqlite: BetterSqlite3.Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-browse-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  state.db = createClient(path);
});
afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Words.' }] }] };
let clock = 1_790_000_000;
async function post(title: string, status: 'published' | 'draft', category: string, tags: string[]) {
  const ref = (name: string) => ({ slug: name.toLowerCase(), name });
  const slug = title.toLowerCase().replace(/\W+/g, '-');
  const { id } = savePost(state.db!, { slug, locale: 'en', title, docJson: DOC, status, rendered: await renderPost(DOC), category: ref(category), tags: tags.map(ref) });
  sqlite.prepare('UPDATE posts SET published_at = ? WHERE id = ? AND published_at IS NOT NULL').run((clock += 86_400), id);
}
const html = (element: ReactElement) => renderToString(element).replace(/<!-- -->/g, '');
const search = (sort?: string) => Promise.resolve<Record<string, string>>(sort ? { sort } : {});
const params = (slug: string) => Promise.resolve({ slug });
/** The post links, in the order a reader sees them. */
const order = (page: string) => [...page.matchAll(/href="\/posts\/([^"]+)"/g)].map((m) => m[1]);

describe.each([
  ['/tags', () => TagsPage(), 'tags'],
  ['/categories', () => CategoriesPage(), 'categories'],
])('%s', (_path, page, kind) => {
  it('⛔ lists each with its PUBLISHED count, and never one only a draft has', async () => {
    await post('One', 'published', 'Life', ['Life']);
    await post('Two', 'published', 'Life', ['Life']);
    await post('Three', 'published', 'engineering', ['engineering']);
    await post('Unfinished', 'draft', 'Life', ['Life']);
    await post('Secret', 'draft', 'Hidden', ['Hidden']);
    const out = html(page());
    const rows = [...out.matchAll(/<li><a href="([^"]+)">([^<]+)<\/a> <span class="count">([^<]+)</g)].map((m) => m.slice(1));
    expect(rows).toEqual([
      [`/${kind}/engineering`, 'engineering', '1 post'],
      [`/${kind}/life`, 'Life', '2 posts'],
    ]);
    expect(out).not.toMatch(/hidden/i);
  });

  it('is a 404 with nothing published', async () => {
    await post('Secret', 'draft', 'Hidden', ['Hidden']);
    expect(() => page()).toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/);
  });
});

describe('sorting a listing by title', () => {
  // ⚠️ Published in an order that is neither alphabetical nor its reverse, and with a
  // number a plain string sort gets wrong.
  beforeEach(async () => {
    for (const title of ['Part 10', 'apples', 'Zebra', 'Part 9']) await post(title, 'published', 'Life', ['Life']);
  });

  it.each([
    ['a tag page', (sort?: string) => TagPage({ params: params('life'), searchParams: search(sort) })],
    ['a category page', (sort?: string) => CategoryPage({ params: params('life'), searchParams: search(sort) })],
    ['the archive', (sort?: string) => ArchivePage({ searchParams: search(sort) })],
  ])('%s: newest first by default, A to Z when asked, and it says which', async (_name, page) => {
    const newest = ['part-9', 'zebra', 'apples', 'part-10'];
    const byDate = html(await page());
    expect(order(byDate)).toEqual(newest);
    expect(byDate).toMatch(/aria-current="true"[^>]*>Newest first/);

    const byTitle = html(await page('title'));
    expect(order(byTitle)).toEqual(['apples', 'part-9', 'part-10', 'zebra']);
    expect(byTitle).toMatch(/aria-current="true"[^>]*>By title/);

    // ⛔ It is a url, so nonsense is the default order and not a crash.
    expect(order(html(await page('drop table')))).toEqual(newest);
  });
});

describe('the ways in', () => {
  it('⛔ the archive links to each index only while it exists', async () => {
    await post('Secret', 'draft', 'Hidden', ['Hidden']);
    expect(html(await ArchivePage({ searchParams: search() }))).not.toMatch(/href="\/(tags|categories)"/);
    await post('One', 'published', 'Life', ['Life']);
    const out = html(await ArchivePage({ searchParams: search() }));
    expect(out).toContain('href="/tags"');
    expect(out).toContain('href="/categories"');
  });

  it('⛔ a publish purges an index only when the post is in it', () => {
    const of = (extra: object) => surfacesFor({ slug: 'p', locales: ['en'], ...extra }, 'https://x').map((u) => u.slice(9));
    expect(of({ tagSlugs: ['a'], categorySlugs: ['b', null] })).toEqual(expect.arrayContaining(['/tags', '/categories']));
    const none = of({ tagSlugs: [], categorySlugs: [null, null] });
    expect(none).not.toContain('/tags');
    expect(none).not.toContain('/categories');
  });
});
