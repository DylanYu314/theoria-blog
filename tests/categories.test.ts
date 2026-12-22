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
import { categoryForPost, getCategoryPage, listCategorySuggestions } from '../src/db/queries/categories';
import { parseCategory } from '../src/lib/taxonomy-slug';
import { publishSurfaces } from '../src/publish/perform';
import { renderPost } from '../src/render/publish';

/** ⭐ #242, ADR-0004 D2. One category per post — `posts.category_id`, first written now. */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-categories-'));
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

async function save(slug: string, status: PostStatus, category?: string, id?: string) {
  const parsed = category === undefined ? undefined : parseCategory(category);
  if (parsed && 'error' in parsed) throw new Error(parsed.error);
  return savePost(db, {
    id,
    slug,
    locale: 'en',
    title: slug,
    docJson: DOC,
    status,
    category: parsed?.category,
    rendered: await renderPost(DOC),
    now: (clock += 60),
  });
}

describe('one category per post', () => {
  it('two spellings are one category, with the first name', async () => {
    const a = await save('a', 'published', 'Engineering');
    const b = await save('b', 'published', 'engineering');
    expect(categoryForPost(db, a.id)).toEqual({ slug: 'engineering', name: 'Engineering' });
    expect(categoryForPost(db, b.id)).toEqual({ slug: 'engineering', name: 'Engineering' });
  });

  it('a second category REPLACES the first — one, not two', async () => {
    const a = await save('a', 'published', 'Life');
    const moved = await save('a', 'published', 'Engineering', a.id);
    expect(categoryForPost(db, a.id)?.slug).toBe('engineering');
    expect(moved.categorySlugs).toEqual({ before: 'life', after: 'engineering' });
  });

  it('an empty name clears it', async () => {
    const a = await save('a', 'published', 'Life');
    await save('a', 'published', '', a.id);
    expect(categoryForPost(db, a.id)).toBeNull();
  });

  /** ⛔ Omitted is not cleared: the API and old callers do not send it. */
  it('a save that sends no category leaves it alone', async () => {
    const a = await save('a', 'published', 'Life');
    await save('a', 'published', undefined, a.id);
    expect(categoryForPost(db, a.id)?.slug).toBe('life');
  });

  it('refuses a name with nothing in it', () => {
    expect(parseCategory('!!!')).toHaveProperty('error');
    expect(parseCategory('   ')).toEqual({ category: null });
  });
});

describe('what a save makes stale (ADR-0004 D6)', () => {
  const SITE = 'https://blog.yoursite.example';
  it('moving a post purges the category it left AND the one it joined', async () => {
    const a = await save('a', 'published', 'Life');
    const moved = await save('a', 'published', '生活', a.id);
    const urls = publishSurfaces(moved, ['en'], SITE);
    expect(urls).toContain(`${SITE}/categories/life`);
    expect(urls).toContain(`${SITE}/categories/%E7%94%9F%E6%B4%BB`);
  });

  it('a delete reports the category, read before the row goes', async () => {
    const a = await save('a', 'published', 'Life');
    expect(deletePostPermanently(db, a.id)?.categorySlug).toBe('life');
  });
});

describe('a category page lists published posts only (D4, D7)', () => {
  it('lists the published post and NOT the draft beside it', async () => {
    await save('live', 'published', 'Life');
    await save('unfinished', 'draft', 'Life');
    expect(getCategoryPage(db, 'life')?.posts.map((p) => p.slug)).toEqual(['live']);
  });

  it('a category only drafts are in has no page', async () => {
    await save('unfinished', 'draft', 'Ideas');
    expect(getCategoryPage(db, 'ideas')).toBeNull();
  });

  it('control: the same category with one published post HAS a page', async () => {
    await save('unfinished', 'draft', 'Ideas');
    await save('announced', 'published', 'Ideas');
    expect(getCategoryPage(db, 'ideas')?.category).toEqual({ slug: 'ideas', name: 'Ideas' });
  });

  it('an emptied category has no page', async () => {
    const a = await save('a', 'published', 'Life');
    await save('a', 'published', 'Engineering', a.id);
    expect(getCategoryPage(db, 'life')).toBeNull();
  });
});

describe('suggestions', () => {
  it('most-used first, and an emptied one is not offered', async () => {
    await save('a', 'published', 'Life');
    await save('b', 'published', 'Engineering');
    await save('c', 'draft', 'Engineering');
    const gone = await save('d', 'published', 'Abandoned');
    await save('d', 'published', '', gone.id);
    expect(listCategorySuggestions(db)).toEqual([
      { slug: 'engineering', name: 'Engineering' },
      { slug: 'life', name: 'Life' },
    ]);
  });
});
