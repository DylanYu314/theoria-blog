import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type BetterSqlite3 from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, openDatabase, type Db } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { getPublishedPost, listAdminPosts, searchPublishedPosts } from '../src/db/queries/posts';
import { paletteStylesheet } from '../src/db/queries/palette';
import { savePost } from '../src/db/queries/publish';
import { publicLocales } from '../src/db/queries/readable';
import { getRevision, listRevisions } from '../src/db/queries/revisions';
import { saveMachineTranslation, sourceOf, translationOf, translationProgress } from '../src/db/queries/translations';
import { chineseLine } from '../src/admin/postMeta';
import { publishSurfaces } from '../src/publish/perform';
import { renderPost } from '../src/render/publish';
import { queueTranslation } from '../src/translate/job';
import type { Problem } from '../src/translate/tagged';
import { performReview, performTakeDown, type ReviewInput } from '../src/translate/review';

/** ⭐ #347. The step that makes a translation public. */

const purged = vi.hoisted(() => ({ urls: [] as string[] }));
vi.mock('@/lib/cloudflare', () => ({
  purgeCloudflare: async (urls: string[]) => {
    purged.urls.push(...urls);
    return { failures: [] };
  },
}));

const NOW = 1_790_000_000;
const doc = (...lines: string[]) => ({ type: 'doc', content: lines.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) });
const ENGLISH = doc('First', 'Second');
const CHINESE = doc('第一', '第二');
const PROBLEM: Problem = { path: [1], attribute: null, source: 'Second', reason: 'tag 1 did not come back', lost: [] };

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
let id: string;

const english = async (over: Record<string, unknown> = {}, body = ENGLISH) =>
  savePost(db, { slug: 'apples', locale: 'en', title: 'Apples', docJson: body, status: 'published', rendered: await renderPost(body), now: NOW - 100, ...over } as never);
const machine = async (over: Record<string, unknown> = {}, now = NOW) =>
  saveMachineTranslation(db, { postId: id, locale: 'zh', title: '苹果', summary: '水果', docJson: CHINESE, rendered: await renderPost(CHINESE), sourceRevisionId: sourceOf(db, id)!.revisionId, problems: [PROBLEM], replace: null, ...over } as never, now);
const zh = () => translationOf(db, id, 'zh')!;
const save = (over: Partial<ReviewInput> = {}, now = NOW + 10) =>
  performReview(db, { postId: id, version: zh().version, stood: zh().status, title: zh().title, summary: zh().summary, docJson: zh().docJson, publish: true, caughtUpTo: null, problemBlocks: [], ...over }, now);
/** Everything there is about one language, and about the post. */
const everything = (locale: string) => ({
  post: sqlite.prepare('SELECT * FROM posts').all(),
  rows: sqlite.prepare('SELECT * FROM post_translations WHERE locale = ?').all(locale),
  revisions: sqlite.prepare('SELECT * FROM post_revisions WHERE locale = ? ORDER BY id').all(locale),
  search: sqlite.prepare('SELECT * FROM post_search WHERE locale = ?').all(locale),
  cjk: sqlite.prepare('SELECT * FROM post_search_cjk WHERE locale = ?').all(locale),
});

beforeEach(async () => {
  purged.urls = [];
  dir = mkdtempSync(join(tmpdir(), 'theoria-review-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
  id = (await english()).id;
  await machine();
});
afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('making it public', () => {
  it('⭐ read and unchanged is reviewed, and only then can a reader have it', async () => {
    expect(getPublishedPost(db, 'apples', 'zh')).toBeNull();
    expect(await save()).toMatchObject({ ok: true, status: 'reviewed', behind: 0 });
    expect(getPublishedPost(db, 'apples', 'zh')?.title).toBe('苹果');
    expect(zh().problems).toEqual([]);
    // Nothing changed, so there is no new revision and the body is the same bytes.
    expect(listRevisions(db, id, 'zh')).toHaveLength(1);
    expect(zh().docJson).toBe(JSON.stringify(CHINESE));
  });

  it('edited is human, stored, rendered and searchable', async () => {
    const edited = doc('第一', '我的话');
    expect(await save({ docJson: JSON.stringify(edited) })).toMatchObject({ ok: true, status: 'human' });
    expect(getPublishedPost(db, 'apples', 'zh')?.html).toContain('我的话');
    expect(searchPublishedPosts(db, '我的话', 'zh').items).toHaveLength(1);
    expect(listRevisions(db, id, 'zh').map((r) => r.kind)).toEqual(['publish', 'save']);
  });

  it('⛔ a colour used only in the Chinese has its rule in the stylesheet', async () => {
    expect(paletteStylesheet(db).css).not.toContain('a3b7c1');
    await save({ docJson: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '红', marks: [{ type: 'textStyle', attrs: { color: '#a3b7c1' } }] }] }] }) });
    expect(paletteStylesheet(db).css).toContain('a3b7c1');
  });

  it('a changed title alone is an edit too, in the search as well', async () => {
    expect(await save({ title: ' 红苹果 ' })).toMatchObject({ status: 'human' });
    expect(zh().title).toBe('红苹果');
    expect(searchPublishedPosts(db, '红苹', 'zh').items).toHaveLength(1);
    expect(searchPublishedPosts(db, '第二', 'zh').items).toHaveLength(1); // the body is still there
  });

  it('⛔ the English, its history, its search entry and the post are byte-identical', async () => {
    const before = { en: everything('en'), zh: everything('zh') };
    await save({ title: '新', docJson: JSON.stringify(doc('新的')) });
    await performTakeDown(db, id, NOW + 20);
    expect(everything('en')).toEqual(before.en);
    // The control: the Chinese ones did change.
    expect(everything('zh').rows).not.toEqual(before.zh.rows);
    expect(everything('zh').revisions).not.toEqual(before.zh.revisions);
    expect(everything('zh').cjk).not.toEqual(before.zh.cjk);
  });

  it('⛔ purges the pages it is on in both languages: the English one links to it', async () => {
    await save();
    expect(purged.urls).toEqual(expect.arrayContaining(['https://blog.yoursite.example/zh/posts/apples', 'https://blog.yoursite.example/zh', 'https://blog.yoursite.example/zh/archive', 'https://blog.yoursite.example/zh/rss.xml', 'https://blog.yoursite.example/zh/atom.xml', 'https://blog.yoursite.example/sitemap.xml']));
    expect(purged.urls).toEqual(expect.arrayContaining(['https://blog.yoursite.example/posts/apples', 'https://blog.yoursite.example/', 'https://blog.yoursite.example/archive']));
  });
});

describe('⛔ what is refused, with nothing saved', () => {
  it('⭐ publishing a text that was replaced while I was reading', async () => {
    const version = zh().version;
    await machine({ title: '没人读过' }, NOW + 5);
    const before = everything('zh');
    expect(await save({ version })).toMatchObject({ ok: false, error: expect.stringContaining('since this page was opened') });
    expect(everything('zh')).toEqual(before);
    expect(getPublishedPost(db, 'apples', 'zh')).toBeNull();
    // The control: with the version that is there now, it goes through.
    expect(await save()).toMatchObject({ ok: true });
  });

  it.each<[string, Partial<ReviewInput>, string]>([
    ['no title', { title: '  ' }, 'needs a title'],
    ['not JSON', { docJson: '{' }, 'could not be read'],
    ['not a document', { docJson: '{"type":"nonsense"}' }, 'could not be read'],
    ['an English revision that is not one', { caughtUpTo: 'made-up' }, 'not in the history'],
  ])('%s', async (_, over, words) => {
    const before = everything('zh');
    expect(await save(over)).toMatchObject({ ok: false, error: expect.stringContaining(words) });
    expect(everything('zh')).toEqual(before);
    expect(purged.urls).toEqual([]);
  });

  it('⛔ a Chinese revision is not an English one to have caught up to', async () => {
    expect(await save({ caughtUpTo: zh().version })).toMatchObject({ ok: false });
  });
});

describe('saving without publishing, and taking down', () => {
  it('⭐ keeps the edit private, keeps the list, and the machine may not replace it unasked', async () => {
    const longer = doc('新', '第一', '第二');
    expect(await save({ publish: false, docJson: JSON.stringify(longer), problemBlocks: [2] })).toMatchObject({ ok: true, status: 'machine' });
    expect(getPublishedPost(db, 'apples', 'zh')).toBeNull();
    expect(purged.urls).toEqual([]); // no reader had it before or has it now
    expect(zh().problems).toEqual([{ ...PROBLEM, path: [2] }]);
    expect(queueTranslation(db, { postId: id, replace: false }, NOW)).toMatchObject({ ok: false });
    await expect(machine()).rejects.toThrow('was not replaced');
    // Publishing it later without another change is still my text.
    expect(await save()).toMatchObject({ status: 'human' });
  });

  it('⭐ taking it down hides it, purges it, and it is still mine', async () => {
    await save();
    purged.urls = [];
    expect(await performTakeDown(db, id, NOW + 20)).toEqual({ ok: true, purgeFailures: [] });
    expect(getPublishedPost(db, 'apples', 'zh')).toBeNull();
    expect(purged.urls).toContain('https://blog.yoursite.example/zh/posts/apples');
    await expect(machine()).rejects.toThrow('was not replaced');
    expect(await performTakeDown(db, id, NOW + 21)).toMatchObject({ ok: false });
    expect(await save()).toMatchObject({ status: 'reviewed' });
  });

  it('⛔ an edited one taken down and put back is still human', async () => {
    await save({ title: '我的' });
    await performTakeDown(db, id, NOW + 20);
    expect(await save()).toMatchObject({ status: 'human' });
  });

  it('asked to, the machine replaces it, and what I had is in the history', async () => {
    await save({ docJson: JSON.stringify(doc('我的')) });
    await machine({ replace: { version: zh().version } }, NOW + 60);
    expect(zh()).toMatchObject({ status: 'machine', myPart: null });
    const old = listRevisions(db, id, 'zh').find((r) => r.kind === 'publish')!;
    expect(getRevision(db, id, old.id)).toMatchObject({ locale: 'zh', doc: doc('我的') });
  });
});

describe('⭐ behind', () => {
  it('the English changes, the Chinese stays up, and says by how many', async () => {
    await save();
    await english({ id }, doc('First', 'Changed'));
    await english({ id }, doc('First', 'Changed again'));
    expect(getPublishedPost(db, 'apples', 'zh')?.title).toBe('苹果');
    expect(translationProgress(db, 'zh').get(id)).toEqual({ state: 'live', behind: 2 });
    // ⛔ Saving the Chinese does not by itself claim it caught up.
    expect(await save({ title: '改' })).toMatchObject({ behind: 2 });
    expect(await save({ caughtUpTo: sourceOf(db, id)!.revisionId })).toMatchObject({ behind: 0 });
  });

  it('⛔ caught up to what was on the page, not to a save made meanwhile', async () => {
    await english({ id }, doc('First', 'Changed'));
    const shown = sourceOf(db, id)!.revisionId;
    await english({ id }, doc('First', 'And again'));
    expect(await save({ caughtUpTo: shown })).toMatchObject({ behind: 1 });
  });

  it('the list filter: none, waiting, live, behind', async () => {
    const none = (await english({ slug: 'pears', title: 'Pears' })).id;
    await english({ slug: 'draft', title: 'Draft', status: 'draft' });
    const found = (chinese: 'none' | 'waiting' | 'live' | 'behind') => listAdminPosts(db, { chinese }).items.map((post) => post.id);
    expect([found('none'), found('waiting'), found('live'), found('behind')]).toEqual([[none], [id], [], []]);
    await save();
    expect([found('waiting'), found('live'), found('behind')]).toEqual([[], [id], []]);
    await english({ id }, doc('First', 'Changed'));
    expect([found('live'), found('behind')]).toEqual([[id], [id]]);
    expect(chineseLine(translationProgress(db, 'zh').get(id)!)).toBe('Chinese live, 1 revision behind');
  });
});

describe('⛔ a change to the English purges the Chinese pages that show it', () => {
  it('only while there are any, and at the old address as well', async () => {
    expect(publicLocales(db, id)).toEqual(['en']);
    await save();
    expect(publicLocales(db, id)).toEqual(['en', 'zh']);
    const moved = await english({ id, slug: 'red-apples' });
    const urls = publishSurfaces(moved, publicLocales(db, id), 'https://x');
    expect(urls).toEqual(expect.arrayContaining(['https://x/zh/posts/apples', 'https://x/zh/posts/red-apples', 'https://x/posts/apples', 'https://x/zh']));
  });
});

describe('⛔ a page opened before it was published or taken down', () => {
  it('cannot take it off the site, or put it back, without knowing', async () => {
    await save();
    expect(await save({ stood: 'machine', publish: false })).toMatchObject({ ok: false, error: expect.stringContaining('reload') });
    expect(zh().status).toBe('reviewed');
    await performTakeDown(db, id, NOW + 20);
    expect(await save({ stood: 'reviewed', title: '改' })).toMatchObject({ ok: false });
    expect(zh().status).toBe('machine');
  });
});

describe('⛔ replacing the one I agreed to replace, and no other', () => {
  it('what I did after saying yes is kept', async () => {
    await save();
    const agreed = { version: zh().version };
    await save({ title: '后来改的' });
    await expect(machine({ replace: agreed }, NOW + 60)).rejects.toThrow('was not replaced');
    expect(zh()).toMatchObject({ title: '后来改的', status: 'human' });
  });

  it('⛔ a machine text with an EARLIER time than my save still counts as the newest', async () => {
    const mine = zh().version;
    await machine({ title: '新译' }, NOW - 5000);
    expect(zh().version).not.toBe(mine);
    expect(await save({ version: mine })).toMatchObject({ ok: false });
  });
});
