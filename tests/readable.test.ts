import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type BetterSqlite3 from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createClient, openDatabase, type Db } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { getCategoryPage, listPublicCategories } from '../src/db/queries/categories';
import { getFolderPage, listPublicFolders } from '../src/db/queries/folders';
import { getNeighbours, getPublishedPost, listArchive, listPostsForFeed, listPublishedPosts, searchPublishedPosts } from '../src/db/queries/posts';
import { savePost } from '../src/db/queries/publish';
import { writingStats } from '../src/db/queries/stats';
import { getTagPage, listPublicTags, relatedPosts } from '../src/db/queries/tags';
import { renderPost } from '../src/render/publish';

/** ⛔ #344. A machine translation is on no public surface until a human has read it. */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
let ids: { a: string; b: string };

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
async function save(locale: string, slug: string, title: string, words: string, id?: string) {
  const d = doc(words);
  return savePost(db, {
    ...(id ? { id } : {}), slug, locale, title, docJson: d, status: 'published', rendered: await renderPost(d),
    tags: [{ slug: 'maths', name: 'Maths' }], category: { slug: 'notes', name: 'Notes' }, now: 1_700_000_000 + (slug === 'b' ? 10 : 0),
  } as never).id;
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-readable-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
  ids = { a: await save('en', 'a', 'Apple', 'fruit'), b: await save('en', 'b', 'Bear', 'animal') };
  // Both have Chinese. `a`'s status is what each test sets; `b` is the one next to it.
  await save('zh', 'a', '苹果', '红色的苹果很好吃', ids.a);
  await save('zh', 'b', '熊', '森林里的大熊', ids.b);
  sqlite.prepare("INSERT INTO folders (id, slug) VALUES ('f', 'shelf')").run();
  sqlite.prepare("INSERT INTO folder_translations (folder_id, locale, name) VALUES ('f', 'en', 'Shelf')").run();
  sqlite.prepare("INSERT INTO folder_posts (folder_id, post_id, position) VALUES ('f', ?, 0), ('f', ?, 1)").run(ids.a, ids.b);
  status(ids.b, 'reviewed');
});
afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});
const status = (id: string, value: string, locale = 'zh') =>
  expect(sqlite.prepare('UPDATE post_translations SET translation_status = ? WHERE post_id = ? AND locale = ?').run(value, id, locale).changes).toBe(1);

/** Whether `a` shows, on everything that takes a language. */
const surfaces: [string, (locale: string) => boolean][] = [
  ['the post', (l) => getPublishedPost(db, 'a', l) !== null],
  ['home and sitemap', (l) => listPublishedPosts(db, l).some((p) => p.slug === 'a')],
  ['archive', (l) => listArchive(db, l).some((p) => p.slug === 'a')],
  ['feeds', (l) => listPostsForFeed(db, l).some((p) => p.slug === 'a')],
  ['previous and next', (l) => getNeighbours(db, 'b', l).previous?.slug === 'a'],
  ['search', (l) => searchPublishedPosts(db, l === 'zh' ? '苹果' : 'fruit', l).items.some((p) => p.slug === 'a')],
  ['a tag', (l) => getTagPage(db, 'maths', l)!.posts.some((p) => p.slug === 'a')],
  ['related posts', (l) => relatedPosts(db, ids.b, l).some((p) => p.slug === 'a')],
  ['a category', (l) => getCategoryPage(db, 'notes', l)!.posts.some((p) => p.slug === 'a')],
  ['a folder', (l) => getFolderPage(db, 'shelf', l)!.posts.some((p) => p.slug === 'a')],
  ['the tag index count', (l) => listPublicTags(db, l)[0]!.postCount === 2],
  ['the category index count', (l) => listPublicCategories(db, l)[0]!.postCount === 2],
  ['the folder index count', (l) => listPublicFolders(db, l)[0]!.postCount === 2],
  ['the writing statistics', (l) => writingStats(db, 1_700_000_100, l).posts === 2],
];

describe.each(surfaces)('%s', (_, shows) => {
  // `source` here is a translation whose writer forgot to say `machine`.
  it.each(['machine', 'stale', 'source'])('⛔ hides a %s translation', (value) => {
    status(ids.a, value);
    expect(shows('zh')).toBe(false);
    // The control: the English post beside it has not gone anywhere.
    expect(shows('en')).toBe(true);
  });

  it.each(['reviewed', 'human'])('shows a %s one', (value) => {
    status(ids.a, value);
    expect(shows('zh')).toBe(true);
  });
});

it('a draft stays hidden, however well read its translation is', () => {
  status(ids.a, 'reviewed');
  sqlite.prepare("UPDATE posts SET status = 'draft' WHERE id = ?").run(ids.a);
  expect(surfaces.filter(([, shows]) => shows('zh')).map(([name]) => name)).toEqual([]);
});

/**
 * ⛔ Found, not listed: a query added next year that writes the rule out for itself fails
 * here, because it will have left out the half about translations.
 */
describe('the rule is written once', () => {
  const LOCALE_FREE: Record<string, string> = {
    'src/analytics/record.ts': 'a view belongs to the post, not to a language',
    'src/analytics/likes.ts': 'a like belongs to the post, not to a language',
    'src/lib/health.ts': 'counts posts',
    'src/backup/check.ts': 'counts posts in a backup, to compare with health',
    'src/db/queries/folders.ts': 'publishedSlugs: which urls to purge',
  };
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => join('src', f));
  const code = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const own = files.filter((f) => /eq\(posts\.status, 'published'\)|WHERE status = 'published'/.test(code(f)));

  it('the scan finds the rule itself - the control', () => {
    expect(own).toContain('src/db/queries/readable.ts');
  });
  it('⛔ and nowhere else but the queries that have no language', () => {
    expect(own.filter((f) => f !== 'src/db/queries/readable.ts').sort()).toEqual(Object.keys(LOCALE_FREE).sort());
  });
  it('⛔ folders.ts keeps exactly one of its own', () => {
    expect(code('src/db/queries/folders.ts').match(/eq\(posts\.status, 'published'\)/g)).toHaveLength(1);
  });
});
