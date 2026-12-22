import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { parseFragment } from 'parse5';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../src/db/client';

/** ⭐ #348. The /zh pages, read off what they render. */

const state = vi.hoisted(() => ({ db: undefined as Db | undefined }));
vi.mock('@/db/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/db/client')>();
  return { ...real, db: () => state.db! };
});

const { createClient, openDatabase } = await import('../src/db/client');
const { applyMigrations } = await import('../src/db/migrate');
const { savePost } = await import('../src/db/queries/publish');
const { saveMachineTranslation } = await import('../src/db/queries/translations');
const { renderPost } = await import('../src/render/publish');
const { namesForPost, saveNames } = await import('../src/db/queries/names');
const { performSaveNames } = await import('../src/translate/names');
const { pageExists } = await import('../src/lib/page-exists');
const cloudflare = await import('../src/lib/cloudflare');
const { WORDS } = await import('../src/i18n/words');
const { default: sitemap } = await import('../src/app/sitemap');
const { GET: enRss } = await import('../src/app/rss.xml/route');
const { GET: enAtom } = await import('../src/app/atom.xml/route');
const { GET: zhRss } = await import('../src/app/(chinese)/zh/rss.xml/route');
const { GET: zhAtom } = await import('../src/app/(chinese)/zh/atom.xml/route');

const EN = 'src/app/(public)';
const ZH = 'src/app/(chinese)/zh';
type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string>> };
type Page = { default: (props: Props) => ReactElement | Promise<ReactElement>; generateMetadata: (props: Props) => unknown };
// A path worked out as the test runs cannot be imported; a list the bundler makes can.
const FILES = (import.meta as unknown as { glob: (p: string[]) => Record<string, () => Promise<unknown>> }).glob(['../src/app/**/{page,layout,not-found}.tsx', '!../src/app/(admin)/**']);
const file = <T,>(path: string) => FILES[`../${path}`]!() as Promise<T>;
const load = (tree: string, path: string) => file<Page>(`${tree}/${path}page.tsx`);

let dir: string;
let sqlite: BetterSqlite3.Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-zh-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  state.db = createClient(path);
});
afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const ref = (name: string) => ({ slug: name.toLowerCase().replace(' ', '-'), name });

/** A published English post; `chinese` is how its translation stands, or none. */
async function post(title: string, chinese?: 'machine' | 'reviewed' | 'human' | 'source') {
  const slug = title.toLowerCase();
  const { id } = savePost(state.db!, { slug, locale: 'en', title, summary: `${title} summary`, docJson: doc(`${title} words`), status: 'published', rendered: await renderPost(doc(`${title} words`)), category: ref('Daily Life'), tags: [ref('Machine Learning')] });
  if (chinese) {
    // Saved as the job saves it, so its search index is the real one; then read, or not.
    const docJson = doc(`中文正文${title}`);
    saveMachineTranslation(state.db!, { postId: id, locale: 'zh', title: `标题${title}`, summary: `摘要${title}`, docJson, rendered: await renderPost(docJson), sourceRevisionId: null, problems: [], replace: null }, 1_790_000_000);
    sqlite.prepare("UPDATE post_translations SET translation_status = ? WHERE post_id = ? AND locale = 'zh'").run(chinese, id);
  }
  return id;
}

const props = (slug = '', search: Record<string, string> = {}): Props => ({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(search) });
async function show(tree: string, path: string, slug?: string, search?: Record<string, string>) {
  const page = await load(tree, path);
  // Text React splits with comments is one text to a reader.
  return renderToString(await page.default(props(slug, search))).replace(/<!-- -->/g, '');
}
const NOT_FOUND = /NEXT_HTTP_ERROR_FALLBACK;404/;

/** Everything a reader sees or hears: the text, and the attributes that are read out. */
function said(html: string): string[] {
  const out: string[] = [];
  type N = { nodeName: string; value?: string; attrs?: { name: string; value: string }[]; childNodes?: N[] };
  const walk = (n: N) => {
    if (n.nodeName === 'script') return;
    if (n.nodeName === '#text' && n.value!.trim()) out.push(n.value!.trim());
    for (const a of n.attrs ?? []) if (['aria-label', 'placeholder', 'title', 'alt'].includes(a.name)) out.push(a.value);
    n.childNodes?.forEach(walk);
  };
  walk(parseFragment(html) as unknown as N);
  return out;
}

const PAGES: [string, string][] = [
  ['', ''],
  ['archive/', ''],
  ['search/', ''],
  ['tags/', ''],
  ['tags/[slug]/', 'machine-learning'],
  ['categories/', ''],
  ['categories/[slug]/', 'daily-life'],
  ['folders/', ''],
  ['folders/[slug]/', 'start'],
  ['posts/[slug]/', 'apples'],
];

function folder(id: string) {
  sqlite.prepare("INSERT INTO folders (id, slug) VALUES ('f', 'start')").run();
  sqlite.prepare("INSERT INTO folder_translations (folder_id, locale, name, description) VALUES ('f', 'en', 'Start Here', 'Read these first')").run();
  sqlite.prepare("INSERT INTO folder_posts (folder_id, post_id, position) VALUES ('f', ?, 0)").run(id);
}

it('⛔ every English page has a Chinese one, but for the two that are English only', () => {
  const pages = (root: string) =>
    (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('page.tsx')).sort();
  expect(pages(EN).filter((f) => !/^(privacy|preview)\//.test(f))).toEqual(pages(ZH).filter((f) => !f.startsWith('[...missing]')));
  expect(PAGES).toHaveLength(pages(EN).length - 2);
});

describe('⭐ a translation nobody has read', () => {
  it.each(['machine', 'source'] as const)('⛔ is a 404 on every Chinese page, and never the English (%s)', async (status) => {
    folder(await post('Apples', status));
    for (const [path, slug] of PAGES) await expect(show(ZH, path, slug), path).rejects.toThrow(NOT_FOUND);
  });

  it('⛔ and no English page links to it', async () => {
    folder(await post('Apples', 'machine'));
    for (const [path, slug] of PAGES) expect(await show(EN, path, slug), path).not.toMatch(/\/zh|中文/);
  });

  it('⭐ the acceptance test: 404 until I have read it, then there', async () => {
    const id = await post('Apples', 'machine');
    await expect(show(ZH, 'posts/[slug]/', 'apples')).rejects.toThrow(NOT_FOUND);
    sqlite.prepare("UPDATE post_translations SET translation_status = 'reviewed' WHERE post_id = ? AND locale = 'zh'").run(id);
    expect(await show(ZH, 'posts/[slug]/', 'apples')).toContain('中文正文Apples');
  });

  it('⛔ a post without one is not on the Chinese lists beside one that has', async () => {
    folder(await post('Apples', 'reviewed'));
    await post('Secretly', 'machine');
    await post('Pears');
    for (const [path, slug] of PAGES) expect(await show(ZH, path, slug, { q: 'words' }), path).not.toMatch(/secretly|pears/i);
    await expect(show(ZH, 'posts/[slug]/', 'pears')).rejects.toThrow(NOT_FOUND);
  });
});

describe('with one I have read', () => {
  beforeEach(async () => {
    folder(await post('Apples', 'reviewed'));
    await post('Bread', 'human');
  });

  it.each(PAGES)('⛔ /zh/%s says nothing in English but what I named', async (path, slug) => {
    // My own words, which have no Chinese yet, spelled as I spelled them: a SLUG here is a
    // name that was not found. The rest is the site talking.
    const mine = /Your Name’s Blog|English|Apples|Bread|Daily Life|Machine Learning|Start Here|Read these first|LinkedIn|Bluesky|RSS|\bX\b/g;
    const left = said(await show(ZH, path, slug)).map((t) => t.replace(mine, '')).filter((t) => /[a-z]{2}/i.test(t));
    expect(left).toEqual([]);
  });

  it('⚠️ and that reading would see English if it were there', async () => {
    expect(said(await show(EN, 'archive/')).filter((t) => /[a-z]{2}/i.test(t)).length).toBeGreaterThan(3);
  });

  it.each(PAGES)('⛔ /zh/%s keeps a reader in Chinese', async (path, slug) => {
    const html = await show(ZH, path, slug);
    const out = [...html.matchAll(/<(?:a|form)\b[^>]*?(?:href|action)="(\/[^"]*)"[^>]*>/g)].filter(([tag]) => !/hreflang="en"/i.test(tag)).map((m) => m[1]!);
    expect(out.filter((href) => !/^\/zh(\/|$|\?)/.test(href))).toEqual([]);
  });

  it.each(PAGES)('/%s and its Chinese link to each other', async (path, slug) => {
    const url = `/${path.replace('[slug]', slug)}`.replace(/\/$/, '');
    expect(await show(EN, path, slug)).toContain(`<a href="/zh${url}" hrefLang="zh-Hans" lang="zh-Hans">中文</a>`);
    expect(await show(ZH, path, slug)).toContain(`<a href="${url || '/'}" hrefLang="en" lang="en">English</a>`);
  });

  it.each(PAGES.filter(([path]) => path !== 'search/'))('/zh/%s names itself as the canonical one', async (path, slug) => {
    const meta = (await (await load(ZH, path)).generateMetadata(props(slug))) as { alternates: { canonical: string } };
    expect(new URL(meta.alternates.canonical).pathname).toBe(`/zh/${path.replace('[slug]', slug)}`.replace(/\/$/, ''));
  });

  it('⛔ tags, categories and folders have my name for them, not their slug', async () => {
    const page = await show(ZH, 'posts/[slug]/', 'apples');
    for (const name of ['Daily Life', 'Machine Learning', 'Start Here']) expect(page).toContain(`>${name}</a>`);
    expect(await show(ZH, 'folders/[slug]/', 'start')).toContain('Read these first');
    // And a Chinese name, once there is one.
    sqlite.prepare("INSERT INTO tag_translations (tag_id, locale, name) SELECT id, 'zh', '机器学习' FROM tags").run();
    expect(await show(ZH, 'posts/[slug]/', 'apples')).toContain('>机器学习</a>');
    expect(await show(EN, 'posts/[slug]/', 'apples')).toContain('>Machine Learning</a>');
  });

  it('a post read through a folder stays in it, in Chinese', async () => {
    expect(await show(ZH, 'posts/[slug]/', 'apples', { folder: 'start' })).toContain('第 1 篇，共 1 篇');
  });

  it('says dates and lengths the Chinese way', async () => {
    const html = await show(ZH, 'posts/[slug]/', 'apples');
    expect(html).toMatch(/\d{4}年\d{1,2}月\d{1,2}日 · 阅读约 1 分钟 · \d+ 字/);
    const months = await show(ZH, 'archive/');
    expect(months).toMatch(/\d{4} 年/);
    expect(months).toMatch(/>[一二三四五六七八九十]+月<\/h3>/);
  });

  it('structured data is about the Chinese page', async () => {
    const html = await show(ZH, 'posts/[slug]/', 'apples');
    const data = JSON.parse(/ld\+json">(.*?)<\/script>/.exec(html)![1]!) as Record<string, string>;
    expect(data).toMatchObject({ inLanguage: 'zh-Hans', headline: '标题Apples' });
    expect(new URL(data.url!).pathname).toBe('/zh/posts/apples');
  });

  it('search finds the Chinese, and only it', async () => {
    expect(await show(ZH, 'search/', '', { q: '中文正文' })).toContain('/zh/posts/apples');
    expect(await show(ZH, 'search/', '', { q: 'words' })).toContain('没有找到');
  });

  it('another spelling of a tag goes to the Chinese one', async () => {
    await expect(show(ZH, 'tags/[slug]/', 'Machine-Learning')).rejects.toMatchObject({ digest: expect.stringContaining(';/zh/tags/machine-learning;308') });
  });
});

describe('the document around each', () => {
  const layout = async (tree: string) => {
    const { default: Layout } = await file<{ default: (p: { children: null }) => ReactElement }>(`${tree}/layout.tsx`);
    return renderToString(Layout({ children: null }));
  };
  it('⛔ says which language it is in', async () => {
    expect(await layout(EN)).toContain('<html lang="en">');
    expect(await layout(ZH)).toContain('<html lang="zh-Hans">');
  });
  it('and its menu is in it', async () => {
    const html = await layout(ZH);
    expect(html).toContain('<a href="/zh/archive">归档</a>');
    expect(said(html)).toEqual(expect.arrayContaining(['首页', '搜索', '浅色']));
    expect(html).toMatch(/<a [^>]*href="\/privacy"[^>]*>隐私政策（英文）<\/a>/);
  });
  it('a wrong address under it is a 404 in Chinese', async () => {
    // ⛔ #275. The page draws it, so it is there without JavaScript; the proxy makes it a 404.
    const missing = await show(ZH, '[...missing]/');
    expect(missing).toContain(WORDS.zh.notFound.title);
    const { default: NotFound } = await file<{ default: () => ReactElement }>(`${ZH}/not-found.tsx`);
    expect(renderToString(NotFound())).toContain(WORDS.zh.notFound.title);
    expect((await load(ZH, '[...missing]/') as unknown as { metadata: { robots: unknown } }).metadata.robots).toEqual({ index: false });
  });
});

/**
 * ⭐ #349. ⛔ Every address the site hands to a crawler or a feed reader is OPENED, by the page
 * that would answer it — with one post in the database whose Chinese nobody has read.
 */
describe('what the site says exists, exists', () => {
  const ORIGIN = 'http://localhost:3000';
  type Meta = { alternates: { canonical: string; languages?: Record<string, string>; types?: Record<string, string> } };
  const metaOf = async (tree: string, path: string, slug = '') => (await (await load(tree, path)).generateMetadata(props(slug))) as Meta;
  const FEEDS = { '/rss.xml': enRss, '/atom.xml': enAtom, '/zh/rss.xml': zhRss, '/zh/atom.xml': zhAtom } as Record<string, () => Response>;

  /** Throws when it is a 404, as the page does. */
  async function open(url: string): Promise<string> {
    expect(url.startsWith(`${ORIGIN}/`) || url === ORIGIN, url).toBe(true);
    const { pathname } = new URL(url);
    const feed = FEEDS[pathname];
    if (feed) {
      expect(feed().status, url).toBe(200);
      return feed().text();
    }
    const [, zh, rest] = /^(\/zh)?(\/.*)?$/.exec(pathname)!;
    const post = /^\/posts\/(.+)$/.exec(rest ?? '');
    if (!post && (rest ?? '/') !== '/') throw new Error(`nothing here opens ${url}`);
    return show(zh ? ZH : EN, post ? 'posts/[slug]/' : '', post?.[1]);
  }

  async function everyUrl(): Promise<string[]> {
    const out = new Set<string>();
    for (const entry of sitemap()) {
      out.add(entry.url);
      for (const url of Object.values(entry.alternates?.languages ?? {})) out.add(url as string);
    }
    for (const [path, feed] of Object.entries(FEEDS)) {
      if (feed().status !== 200) continue;
      out.add(`${ORIGIN}${path}`);
      for (const [url] of (await feed().text()).matchAll(/http:\/\/localhost:3000[^<"&\s]*/g)) out.add(url);
    }
    for (const [tree, path, slug] of [[EN, '', ''], [ZH, '', ''], [EN, 'posts/[slug]/', 'apples'], [ZH, 'posts/[slug]/', 'apples'], [EN, 'posts/[slug]/', 'secretly']] as const) {
      const { alternates } = await metaOf(tree, path, slug);
      for (const url of [alternates.canonical, ...Object.values(alternates.languages ?? {}), ...Object.values(alternates.types ?? {})]) out.add(url);
    }
    return [...out];
  }

  it('⭐ all of it opens, and the unread one is nowhere', async () => {
    await post('Apples', 'reviewed');
    await post('Secretly', 'machine');
    const urls = await everyUrl();
    expect(urls).toEqual(expect.arrayContaining([`${ORIGIN}/zh/posts/apples`, `${ORIGIN}/posts/secretly`, `${ORIGIN}/zh/rss.xml`, `${ORIGIN}/zh`]));
    expect(urls.filter((url) => url.includes('/zh/posts/secretly'))).toEqual([]);
    for (const url of urls) await open(url);
    // ⚠️ The control: opening does fail for one that is not there.
    await expect(open(`${ORIGIN}/zh/posts/secretly`)).rejects.toThrow(NOT_FOUND);
  });

  it('⛔ with nothing read, there is no trace of Chinese at all', async () => {
    await post('Secretly', 'machine');
    expect(JSON.stringify(sitemap())).not.toMatch(/zh/);
    expect(zhRss().status).toBe(404);
    expect(zhAtom().status).toBe(404);
    expect((await metaOf(EN, 'posts/[slug]/', 'secretly')).alternates.languages).toBeUndefined();
    expect((await metaOf(EN, '')).alternates.languages).toBeUndefined();
  });

  it('each version names both, itself included, by its language', async () => {
    await post('Apples', 'human');
    const both = { en: `${ORIGIN}/posts/apples`, 'zh-Hans': `${ORIGIN}/zh/posts/apples`, 'x-default': `${ORIGIN}/posts/apples` };
    expect((await metaOf(EN, 'posts/[slug]/', 'apples')).alternates.languages).toEqual(both);
    expect((await metaOf(ZH, 'posts/[slug]/', 'apples')).alternates.languages).toEqual(both);
    expect(sitemap().filter((e) => e.url.endsWith('/posts/apples')).map((e) => e.alternates!.languages)).toEqual([both, both]);
  });

  it('each feed is one language, and says which', async () => {
    await post('Apples', 'reviewed');
    const [en, zh] = [await enRss().text(), await zhRss().text()];
    expect(en).toContain('<language>en</language>');
    expect(zh).toContain('<language>zh-Hans</language>');
    expect(zh).toContain('<title>标题Apples</title>');
    expect(zh).toContain(`<atom:link href="${ORIGIN}/zh/rss.xml"`);
    expect(en).not.toMatch(/标题|\/zh/);
    expect(await zhAtom().text()).toContain('xml:lang="zh-Hans"');
    // The home page of each points at its own, and so does its menu.
    expect(Object.values((await metaOf(ZH, '')).alternates.types!)).toEqual([`${ORIGIN}/zh/rss.xml`, `${ORIGIN}/zh/atom.xml`]);
  });

  it('⛔ says when the CHINESE last changed', async () => {
    const id = await post('Apples', 'reviewed');
    sqlite.prepare('UPDATE posts SET updated_at = 1000 WHERE id = ?').run(id);
    sqlite.prepare("UPDATE post_translations SET updated_at = 2000 WHERE post_id = ? AND locale = 'zh'").run(id);
    const when = Object.fromEntries(sitemap().map((e) => [new URL(e.url).pathname, Number(e.lastModified) / 1000]));
    expect(when).toMatchObject({ '/posts/apples': 1000, '/zh/posts/apples': 2000 });
  });
});

describe('⭐ #369: the Chinese names', () => {
  const named = (id: string, over: Record<string, string> = {}) =>
    namesForPost(state.db!, id, 'zh').map(({ kind, id: of }) => ({ kind, id: of, name: { category: '日常', tag: '机器学习', folder: '从这里开始' }[kind], description: kind === 'folder' ? '先读这些，再读别的' : '', ...over }));

  it('are on every Chinese page once saved, and on no English one', async () => {
    const id = await post('Apples', 'human');
    folder(id);
    expect(namesForPost(state.db!, id, 'zh').map((n) => [n.kind, n.english, n.englishDescription, n.name])).toEqual([
      ['category', 'Daily Life', '', ''],
      ['tag', 'Machine Learning', '', ''],
      ['folder', 'Start Here', 'Read these first', ''],
    ]);
    const english = await Promise.all(PAGES.map(([path, slug]) => show(EN, path, slug)));
    const mine = /Daily Life|Machine Learning|Start Here|Read these first/;
    const before = (await Promise.all(PAGES.map(([path, slug]) => show(ZH, path, slug)))).join('');
    expect(before).toMatch(mine);

    expect(await performSaveNames(state.db!, named(id))).toMatchObject({ ok: true });
    const after = (await Promise.all(PAGES.map(([path, slug]) => show(ZH, path, slug)))).join('');
    expect(after).not.toMatch(mine);
    // The full-width comma is mine, and stays one.
    for (const word of ['日常', '机器学习', '从这里开始', '先读这些，再读别的']) expect(after).toContain(word);
    expect(await Promise.all(PAGES.map(([path, slug]) => show(EN, path, slug)))).toEqual(english);
  });

  it('⛔ purge the Chinese pages of EVERY public post under the name, and no others', async () => {
    const id = await post('Apples', 'human');
    await post('Pears', 'human');
    await post('Plums', 'machine');
    let purged: string[] = [];
    const spy = vi.spyOn(cloudflare, 'purgeCloudflare').mockImplementation(async (urls) => {
      purged = urls.map((url) => new URL(url).pathname);
      return { attempted: urls.length, purged: 0, failures: ['the edge said no'] };
    });
    const tag = named(id).filter((n) => n.kind === 'tag');
    expect(await performSaveNames(state.db!, tag)).toEqual({ ok: true, purgeFailures: ['the edge said no'] });
    spy.mockRestore();
    expect(purged).toEqual(expect.arrayContaining(['/zh/posts/apples', '/zh/posts/pears', '/zh/tags/machine-learning', '/zh/tags', '/zh']));
    expect(purged).not.toContain('/zh/posts/plums');
    expect(purged).not.toContain('/posts/apples');
    expect(new Set(purged).size).toBe(purged.length);
  });

  it.each(['category', 'folder'] as const)('⛔ a %s reaches its posts too', async (kind) => {
    const id = await post('Apples', 'human');
    folder(id);
    expect(saveNames(state.db!, 'zh', named(id).filter((n) => n.kind === kind))).toEqual({ ok: true, postIds: [id] });
  });

  it('an emptied name gives the English one back', async () => {
    const id = await post('Apples', 'human');
    folder(id);
    saveNames(state.db!, 'zh', named(id));
    saveNames(state.db!, 'zh', named(id, { name: ' ', description: '' }));
    expect(namesForPost(state.db!, id, 'zh').map((n) => [n.english, n.name, n.description])).toEqual([['Daily Life', '', ''], ['Machine Learning', '', ''], ['Start Here', '', '']]);
    expect(await show(ZH, 'folders/[slug]/', 'start')).toContain('Start Here');
  });

  it.each([
    ['one is gone', (all: ReturnType<typeof named>) => [all[0]!, { ...all[1]!, id: 'gone' }], /no longer exists/],
    ['one is too long', (all: ReturnType<typeof named>) => [all[0]!, { ...all[1]!, name: '长'.repeat(41) }], /longer than 40/],
    ['a description has no name', (all: ReturnType<typeof named>) => [all[0]!, { ...all[2]!, name: '' }], /needs a Chinese name/],
    ['a description is too long', (all: ReturnType<typeof named>) => [all[0]!, { ...all[2]!, description: '长'.repeat(501) }], /at most 500/],
  ])('⛔ saves none of them when %s', async (_, change, words) => {
    const id = await post('Apples', 'human');
    folder(id);
    expect(saveNames(state.db!, 'zh', change(named(id)))).toEqual({ ok: false, error: expect.stringMatching(words) });
    expect(namesForPost(state.db!, id, 'zh').map((n) => n.name)).toEqual(['', '', '']);
  });

  it('⛔ cannot touch the English names', () => {
    expect(() => saveNames(state.db!, 'en', [])).toThrow(/other languages/);
  });
});

describe('⛔ #275: the proxy and the page agree on what exists', () => {
  /** What the page itself does: a 404, or anything else, a redirect included. */
  const there = (tree: string, path: string, slug?: string) => show(tree, path, slug).then(() => true, (error: Error & { digest?: string }) => {
    if (!NOT_FOUND.test(String(error.digest ?? error.message)) && !/NEXT_REDIRECT/.test(String(error.digest))) throw error;
    return !NOT_FOUND.test(String(error.digest ?? error.message));
  });
  const SLUGS = ['machine-learning', 'daily-life', 'start', 'apples', 'pears', 'drafty', 'nope', 'Machine-Learning', 'Nope', '!!!', '%E0%A4%A', '%E6%95%B0'];

  it.each([
    ['nothing at all', async () => {}],
    ['only a draft', async () => void folder(await draft())],
    ['an unread translation', async () => void folder(await post('Apples', 'machine'))],
    ['one read, one not', async () => (folder(await post('Apples', 'human')), await post('Pears', 'machine'), void (await draft()))],
  ])('with %s', async (name, arrange) => {
    await arrange();
    const seen = new Set<boolean>();
    for (const tree of [EN, ZH]) {
      for (const [path] of PAGES) {
        for (const slug of path.includes('[slug]') ? SLUGS : ['']) {
          const address = `${tree === ZH ? '/zh' : ''}/${path.replace('[slug]', slug)}`.replace(/(.)\/$/, '$1');
          const page = await there(tree, path, slug);
          seen.add(page);
          expect(pageExists(state.db!, address), `${address}, ${name}`).toBe(page);
        }
      }
    }
    // The control: both answers were met.
    expect(seen.size).toBe(2);
  });

  async function draft() {
    const { id } = savePost(state.db!, { slug: 'drafty', locale: 'en', title: 'Drafty', summary: '', docJson: doc('x'), status: 'draft', rendered: await renderPost(doc('x')), category: ref('Daily Life'), tags: [ref('Machine Learning')] });
    return id;
  }

  it('an address of neither: the page decides in English, and under /zh it is missing', async () => {
    await post('Apples', 'human');
    for (const path of ['/privacy', '/preview/x', '/posts/apples/more']) expect(pageExists(state.db!, path), path).toBe(true);
    for (const path of ['/zh/privacy', '/zh/preview/x', '/zh/posts/apples/more', '/zh/nope']) expect(pageExists(state.db!, path), path).toBe(false);
    // The feeds say 404 for themselves, and ⛔ every route under /zh is one it knows.
    const routes = (readdirSync(ZH, { recursive: true }) as string[]).filter((f) => f.endsWith('route.ts')).map((f) => f.replace('/route.ts', ''));
    expect(routes.sort()).toEqual(['atom.xml', 'rss.xml']);
    for (const route of routes) expect(pageExists(state.db!, `/zh/${route}`), route).toBe(true);
  });
});
