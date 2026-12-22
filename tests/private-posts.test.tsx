import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../src/db/client';
import type { PostStatus } from '../src/db/queries/publish';

/**
 * ⭐ #409. A life, a year at a time: thirty posts in one category and one folder, tagged by
 * year and by subject. Some are public, some are only mine, and one opens in ten years.
 *
 * ⛔ Every "it is not there" below is asked again of the SAME post once it is public. A
 * surface that shows nothing at all would pass the first half and fail the second.
 */

const state = vi.hoisted(() => ({ db: undefined as Db | undefined, admin: true }));
vi.mock('@/db/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../src/db/client')>()), db: () => state.db! }));
vi.mock('@/auth/requireAdmin', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/auth/requireAdmin')>();
  return { ...real, requireAdmin: async () => { if (!state.admin) throw new real.NotAuthorisedError(); } };
});
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

const { createClient, openDatabase } = await import('../src/db/client');
const { applyMigrations } = await import('../src/db/migrate');
const { performPublish } = await import('../src/publish/perform');
const { publishDueScheduled } = await import('../src/publish/scheduled');
const { getCategoryPage, listPublicCategories } = await import('../src/db/queries/categories');
const { createFolder, folderPlace, getFolderPage, listPublicFolders, myPlaces, saveFolder } = await import('../src/db/queries/folders');
const { getNeighbours, getPublishedPost, listAdminPosts, listArchive, listPostsForFeed, listPublishedPosts, searchPublishedPosts } = await import('../src/db/queries/posts');
const { getTagPage, listPublicTags, relatedPosts } = await import('../src/db/queries/tags');
const { createPreviewLink, resolvePreview } = await import('../src/db/queries/preview-links');
const { restoreFromTrash, trashPost } = await import('../src/db/queries/trash');
const { pageExists } = await import('../src/lib/page-exists');
const { recordView } = await import('../src/analytics/record');
const { postMetaLine } = await import('../src/admin/postMeta');
const { queueTranslation } = await import('../src/translate/job');
const { POST } = await import('../src/app/api/admin/posts/route');

const NOW = Date.UTC(2026, 11, 22, 12) / 1000;
const TEN_YEARS = Date.UTC(2036, 11, 22, 12) / 1000;
const BORN = 1997;
const SUBJECTS = ['science', 'philosophy', 'good memory', 'cute things', 'family'];

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
let folder: string;
const id: Record<number, string> = {};

const body = (year: number) =>
  JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `What happened in ${year}, zebra${year}.` }] }] });
const write = (year: number, status: PostStatus, more: Record<string, unknown> = {}) =>
  performPublish({
    ...(id[year] ? { id: id[year] } : {}), slug: `my-${year}`, title: `The year ${year}`, docJson: body(year), status,
    tags: [String(year), SUBJECTS[year % 5]!, SUBJECTS[(year + 2) % 5]!], category: 'Biography', ...more,
  });
const row = (year: number) => sqlite.prepare('SELECT status, scheduled_for AS opens, published_at AS published FROM posts WHERE slug = ?').get(`my-${year}`);

/** 2003 is private; every third year is; the rest are public. */
const SECRET = 2003;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-private-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = state.db = createClient(path);
  state.admin = true;
  for (const key of Object.keys(id)) delete id[Number(key)];
  vi.useFakeTimers({ toFake: ['Date'] });
  for (let year = BORN; year < BORN + 30; year++) {
    vi.setSystemTime((NOW - 86_400 + (year - BORN) * 60) * 1000);
    const saved = await write(year, year % 3 === SECRET % 3 ? 'private' : 'published');
    if (!saved.ok) throw new Error(saved.error);
    id[year] = saved.id;
  }
  vi.setSystemTime(NOW * 1000);
  const made = createFolder(db, { name: "My life" });
  if (!made.ok) throw new Error(made.error);
  folder = made.slug;
  const saved = saveFolder(db, { id: made.id, name: "My life", description: '', postIds: Object.values(id) });
  if (!saved.ok) throw new Error(saved.error);
});
afterEach(() => {
  vi.useRealTimers();
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const has = (list: { slug: string }[]) => list.some((post) => post.slug === `my-${SECRET}`);
const surfaces: [string, () => boolean][] = [
  ['its address', () => getPublishedPost(db, `my-${SECRET}`) !== null],
  ['its address, asked by the proxy', () => pageExists(db, `/posts/my-${SECRET}`)],
  ['home and sitemap', () => has(listPublishedPosts(db))],
  ['the archive', () => has(listArchive(db))],
  ['the feeds', () => has(listPostsForFeed(db))],
  ['search', () => has(searchPublishedPosts(db, `zebra${SECRET}`).items)],
  ['the category', () => has(getCategoryPage(db, 'biography')!.posts)],
  ['the folder', () => has(getFolderPage(db, folder)!.posts)],
  ['its place in the folder', () => folderPlace(db, folder, `my-${SECRET}`) !== null],
  ['the next one in the folder', () => folderPlace(db, folder, `my-${SECRET - 1}`)!.next?.slug === `my-${SECRET}`],
  ['a tag it shares', () => has(getTagPage(db, 'cute-things')!.posts)],
  ['a tag only it has', () => getTagPage(db, String(SECRET)) !== null || listPublicTags(db).some((tag) => tag.slug === String(SECRET))],
  ['related posts', () => Object.values(id).some((other) => has(relatedPosts(db, other)))],
  ['the count of the category', () => listPublicCategories(db)[0]!.postCount === 21],
  ['the count of the folder', () => listPublicFolders(db)[0]!.postCount === 21],
  ['the view counter', () => recordView(db, { slug: `my-${SECRET}`, fetchSite: 'same-origin', userAgent: 'Mozilla/5.0', ip: '203.0.113.9', referrer: null, country: null } as never, NOW).recorded],
];

describe('⛔ a private post is nowhere', () => {
  it.each(surfaces)('%s', async (_where, shows) => {
    expect(shows()).toBe(false);
    expect(await write(SECRET, 'published')).toMatchObject({ ok: true });
    expect(shows()).toBe(true); // the control: the same question, once it is public
  });

  it('previous and next step over it', async () => {
    const next = () => getNeighbours(db, `my-${SECRET - 1}`)?.next?.slug;
    expect(next()).toBe(`my-${SECRET + 1}`);
  });

  it('⛔ no preview link opens it: not a new one, and not one made while it was a draft', async () => {
    await write(SECRET, 'draft');
    const early = createPreviewLink(db, id[SECRET]!, NOW)!;
    expect(resolvePreview(db, early.token, NOW + 1)).not.toBeNull(); // the control
    await write(SECRET, 'private');
    expect(resolvePreview(db, early.token, NOW + 1)).toBeNull();
    expect(createPreviewLink(db, id[SECRET]!, NOW)).toBeNull();
  });

  it('making a public post private takes it off, and gives it no date', async () => {
    expect(getPublishedPost(db, 'my-2004')).not.toBeNull();
    await write(2004, 'private');
    expect(getPublishedPost(db, 'my-2004')).toBeNull();
    expect(row(2004)).toMatchObject({ status: 'private', opens: null });
  });
});

describe('⭐ opening on a date', () => {
  it('opens in ten years, at that minute, and not one earlier', async () => {
    expect(await write(SECRET, 'private', { scheduledFor: TEN_YEARS })).toMatchObject({ ok: true, status: 'private' });
    vi.setSystemTime((TEN_YEARS - 60) * 1000);
    expect(await publishDueScheduled(db, TEN_YEARS - 60)).toEqual([]);
    expect(row(SECRET)).toEqual({ status: 'private', opens: TEN_YEARS, published: null });

    vi.setSystemTime(TEN_YEARS * 1000);
    expect(await publishDueScheduled(db, TEN_YEARS)).toEqual([`my-${SECRET}`]);
    expect(row(SECRET)).toEqual({ status: 'published', opens: null, published: TEN_YEARS });
    expect(has(getFolderPage(db, folder)!.posts)).toBe(true);
    expect(getTagPage(db, String(SECRET))).not.toBeNull(); // its tags were kept
  });

  it('⛔ one with no date never opens, a hundred years from now', async () => {
    const later = NOW + 100 * 365 * 86_400;
    vi.setSystemTime(later * 1000);
    expect(await publishDueScheduled(db, later)).toEqual([]);
    expect(row(SECRET)).toMatchObject({ status: 'private' });
  });

  it('editing keeps the date when it is not mentioned, and drops it when I clear it', async () => {
    await write(SECRET, 'private', { scheduledFor: TEN_YEARS });
    await write(SECRET, 'private');
    expect(row(SECRET)).toMatchObject({ opens: TEN_YEARS });
    await write(SECRET, 'private', { scheduledFor: null });
    expect(row(SECRET)).toMatchObject({ opens: null });
  });

  it('⛔ scheduled for tomorrow and then made private: it does not open tomorrow', async () => {
    await write(SECRET, 'scheduled', { scheduledFor: NOW + 86_400 });
    await write(SECRET, 'private');
    expect(row(SECRET)).toEqual({ status: 'private', opens: null, published: null });
  });

  it('a date in the past is refused, and nothing changes', async () => {
    expect(await write(SECRET, 'private', { scheduledFor: NOW - 1 })).toMatchObject({ ok: false, reason: 'schedule-in-past' });
    expect(row(SECRET)).toEqual({ status: 'private', opens: null, published: null });
  });

  it('⛔ one in Trash does not open, and comes back a draft with no date', async () => {
    await write(SECRET, 'private', { scheduledFor: TEN_YEARS });
    trashPost(db, id[SECRET]!, NOW);
    expect(await publishDueScheduled(db, TEN_YEARS)).toEqual([]);
    restoreFromTrash(db, id[SECRET]!, NOW);
    expect(row(SECRET)).toEqual({ status: 'draft', opens: null, published: null });
  });
});

describe('what I see', () => {
  it('its own tab, counted, and in the active list', () => {
    const mine = listAdminPosts(db, { status: 'private' });
    expect(mine.items.map((post) => post.slug).sort()).toEqual([1997, 2000, 2003, 2006, 2009, 2012, 2015, 2018, 2021, 2024].map((y) => `my-${y}`));
    expect(mine.counts).toMatchObject({ private: 10, published: 20, all: 30 });
  });

  it('I can find one by its category, folder and subject together', () => {
    const found = listAdminPosts(db, { category: 'biography', folder, tag: 'family', status: 'private' }).items;
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((post) => post.status === 'private')).toBe(true);
    expect(found.length).toBeLessThan(10); // the tag narrows it
  });

  it('the list says when it opens, or that it does not', () => {
    const post = listAdminPosts(db, { status: 'private' }).items[0]!;
    expect(postMetaLine(post, NOW)).toContain('only I can read it');
    expect(postMetaLine({ ...post, scheduledFor: TEN_YEARS }, NOW)).toMatch(/until 22 Dec 2036/);
    expect(postMetaLine({ ...post, scheduledFor: NOW - 60 }, NOW)).toContain('overdue');
  });

  it('⭐ in the folder I turn from year to year, private ones included; a reader does not', () => {
    expect(myPlaces(db, id[SECRET]!)).toEqual([
      { name: "My life", position: 7, total: 30, previous: { id: id[2002], title: 'The year 2002' }, next: { id: id[2004], title: 'The year 2004' } },
    ]);
    expect(folderPlace(db, folder, 'my-2002')).toMatchObject({ total: 20, next: { slug: 'my-2004' } });
  });

  it('⛔ my page shows it to me, and is a 404 to anybody else', async () => {
    const page = await import('../src/app/(admin)/admin/(signed-in)/posts/[id]/read/page');
    const open = () => page.default({ params: Promise.resolve({ id: id[SECRET]! }) });
    const html = renderToStaticMarkup(await open());
    expect(html).toContain(`zebra${SECRET}`);
    expect(html).toContain(`/admin/posts/${id[2004]}/read`); // and turns to the next year
    state.admin = false;
    await expect(open()).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/);
  });

  it('⛔ it is never sent to the translator', () => {
    expect(queueTranslation(db, { postId: id[SECRET]! } as never, NOW)).toEqual({ ok: false, error: 'only a published post is sent to the translator' });
  });
});

describe('⛔ the API', () => {
  const send = (more: object) =>
    POST(new Request('http://localhost:3000/api/admin/posts', { method: 'POST', body: JSON.stringify({ id: id[SECRET], slug: `my-${SECRET}`, title: 'x', docJson: body(SECRET), ...more }) }));

  it('private stays private, and a word it does not know changes nothing', async () => {
    expect((await send({ status: 'private' })).status).toBe(201);
    expect(row(SECRET)).toMatchObject({ status: 'private' });
    expect((await send({ status: 'Private' })).status).toBe(400);
    expect(row(SECRET)).toMatchObject({ status: 'private' });
  });

  it('the control: published still publishes', async () => {
    expect((await send({ status: 'published' })).status).toBe(201);
    expect(row(SECRET)).toMatchObject({ status: 'published' });
  });
});
