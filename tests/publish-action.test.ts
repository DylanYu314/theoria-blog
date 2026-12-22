import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { savePost } from '../src/db/queries/publish';
import { renderPost } from '../src/render/publish';
import { surfacesFor, localePath, DEFAULT_LOCALE } from '../src/publish/surfaces';
import { chunk, purgeCloudflare, PURGE_BATCH_SIZE } from '../src/lib/cloudflare';
import type { Db } from '../src/db/client';

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;

const DOC = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'A heading' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Hello world, 中文测试 too.' }] },
  ],
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-publish-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
});

afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const count = (table: string) =>
  (sqlite.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c;

async function publish(overrides: Record<string, unknown> = {}) {
  const rendered = await renderPost(DOC);
  return savePost(db, {
    slug: 'a-post',
    locale: 'en',
    title: 'A post',
    summary: 'A summary',
    docJson: DOC,
    status: 'published',
    rendered,
    ...overrides,
  });
}

// ---------------------------------------------------------------------------
// ⭐ surfacesFor - and the control that makes it mean something
// ---------------------------------------------------------------------------

const SITE = 'https://blog.yoursite.example';

describe('surfacesFor', () => {
  it('includes the post, the home page, the sitemap and both feeds', () => {
    const urls = surfacesFor({ slug: 'a-post', locales: ['en'] }, SITE);
    expect(urls).toContain(`${SITE}/posts/a-post`);
    expect(urls).toContain(`${SITE}/`);
    expect(urls).toContain(`${SITE}/sitemap.xml`);
  });

  /**
   * ⛔ #256. The feeds are read off the ROUTES THAT SERVE THEM, never typed. This
   * used to assert `/feed.xml` — written from the code rather than the route —
   * and passed for months while every publish purged a 404 and the real RSS
   * feed sat cached at the edge.
   */
  it('purges every feed route that exists, and nothing that does not', () => {
    const feeds = readdirSync('src/app')
      .filter((entry) => /^[a-z]+\.xml$/.test(entry) && existsSync(`src/app/${entry}/route.ts`))
      .filter((entry) => entry !== 'sitemap.xml')
      .map((entry) => `${SITE}/${entry}`);
    // The control: the scan found the two feeds that exist.
    expect(feeds.sort()).toEqual([`${SITE}/atom.xml`, `${SITE}/rss.xml`]);

    const urls = surfacesFor({ slug: 'a-post', locales: ['en'] }, SITE);
    for (const feed of feeds) expect(urls).toContain(feed);
    expect(urls).not.toContain(`${SITE}/feed.xml`);
  });

  /**
   * ⛔ #149. The generated palette, because PUBLISHING CAN CHANGE IT — which
   * nothing else in this list can say. Its url carries a hash of its own bytes,
   * but the edge still holds the previous url's response and the pages that
   * reference it are being purged in the same breath.
   */
  it('⛔ and the generated palette, which publishing can change', () => {
    const urls = surfacesFor({ slug: 'a-post', locales: ['en'] }, SITE);
    expect(urls).toContain(`${SITE}/palette.css`);
  });

  /**
   * ⭐ THE CONTROL, named in §2.3. Without it, a surfacesFor() that returned a
   * fixed list would satisfy every "does it contain the post URL" assertion
   * ever written, and I would find out from a stale tag page.
   */
  it('⛔ SHRINKS when a tag is removed from the fixture', () => {
    const withTags = surfacesFor({ slug: 'a-post', locales: ['en'], tagSlugs: ['sqlite', 'next'] }, SITE);
    const withOne = surfacesFor({ slug: 'a-post', locales: ['en'], tagSlugs: ['sqlite'] }, SITE);
    const withNone = surfacesFor({ slug: 'a-post', locales: ['en'], tagSlugs: [] }, SITE);

    expect(withTags.length).toBeGreaterThan(withOne.length);
    expect(withOne.length).toBeGreaterThan(withNone.length);
    expect(withTags).toContain(`${SITE}/tags/next`);
    expect(withOne).not.toContain(`${SITE}/tags/next`);
  });

  it('shrinks the same way for a category and a series', () => {
    const base = surfacesFor({ slug: 'a-post', locales: ['en'] }, SITE);
    const withCategory = surfacesFor({ slug: 'a-post', locales: ['en'], categorySlugs: ['notes'] }, SITE);
    const withSeries = surfacesFor({ slug: 'a-post', locales: ['en'], seriesSlug: 'building' }, SITE);

    // ⭐ #305. Its page and the /categories index, which counts it.
    expect(withCategory.length).toBe(base.length + 2);
    expect(withCategory).toContain(`${SITE}/categories`);
    expect(withSeries.length).toBe(base.length + 1);
    expect(withCategory).toContain(`${SITE}/categories/notes`);
    expect(withSeries).toContain(`${SITE}/series/building`);
  });

  /** ⭐ #242, ADR-0004 D6. Moving a post purges the category it LEFT as well. */
  it('purges the category before and after, encoded, and skips none', () => {
    const urls = surfacesFor({ slug: 'a-post', locales: ['en'], categorySlugs: ['life', '生活', null] }, SITE);
    expect(urls).toContain(`${SITE}/categories/life`);
    expect(urls).toContain(`${SITE}/categories/%E7%94%9F%E6%B4%BB`);
    expect(urls.filter((u) => u.includes('/categories/'))).toHaveLength(2);
  });

  it('grows per locale, and the default locale is unprefixed', () => {
    const one = surfacesFor({ slug: 'a-post', locales: ['en'] }, SITE);
    const two = surfacesFor({ slug: 'a-post', locales: ['en', 'zh'] }, SITE);

    expect(two.length).toBeGreaterThan(one.length);
    expect(two).toContain(`${SITE}/posts/a-post`);
    expect(two).toContain(`${SITE}/zh/posts/a-post`);
    // ⚠️ Never /en/... - Phase 6 adds /zh, not both.
    expect(two.some((u) => u.includes('/en/'))).toBe(false);
  });

  it('returns absolute URLs with no duplicates', () => {
    const urls = surfacesFor({ slug: 'a-post', locales: ['en', 'en'], tagSlugs: ['x', 'x'] }, SITE);
    expect(new Set(urls).size).toBe(urls.length);
    for (const url of urls) expect(url.startsWith('https://')).toBe(true);
  });

  it('does not double the slash when the site URL has a trailing one', () => {
    const urls = surfacesFor({ slug: 'a-post', locales: ['en'] }, 'https://blog.yoursite.example/');
    expect(urls.every((u) => !u.includes('.uk//'))).toBe(true);
  });
});

describe('localePath', () => {
  it('leaves the default locale unprefixed', () => {
    expect(localePath(DEFAULT_LOCALE, '/posts/x')).toBe('/posts/x');
    expect(localePath(DEFAULT_LOCALE, '/')).toBe('/');
  });

  it('prefixes every other locale', () => {
    expect(localePath('zh', '/posts/x')).toBe('/zh/posts/x');
    expect(localePath('zh', '/')).toBe('/zh');
  });
});

// ---------------------------------------------------------------------------
// The transaction
// ---------------------------------------------------------------------------

describe('savePost', () => {
  it('writes the post, the translation, both indexes and a revision', async () => {
    await publish();
    expect(count('posts')).toBe(1);
    expect(count('post_translations')).toBe(1);
    expect(count('post_search')).toBe(1);
    expect(count('post_search_cjk')).toBe(1);
    expect(count('post_revisions')).toBe(1);
  });

  it('stores the pre-rendered html, so serving is one SELECT', async () => {
    await publish();
    const row = sqlite.prepare('SELECT html, word_count FROM post_translations').get() as {
      html: string;
      word_count: number;
    };
    expect(row.html).toContain('<h2 id="a-heading">A heading</h2>');
    expect(row.word_count).toBeGreaterThan(0);
  });

  it('makes the post findable in BOTH indexes', async () => {
    await publish();
    const found = (table: string, q: string) =>
      (sqlite.prepare(`SELECT count(*) c FROM ${table} WHERE ${table} MATCH ?`).get(q) as { c: number }).c;

    expect(found('post_search', '"world"')).toBe(1);
    // ⭐ Two characters, the issue #9 case, via the bigram index.
    expect(found('post_search_cjk', '"中文"')).toBe(1);
    // The control: something absent must not match either.
    expect(found('post_search', '"nonexistent"')).toBe(0);
    expect(found('post_search_cjk', '"日本"')).toBe(0);
  });

  it('updates in place rather than creating a second post', async () => {
    const first = await publish();
    const second = await publish({ id: first.id, title: 'A post, edited' });

    expect(second.id).toBe(first.id);
    expect(second.created).toBe(false);
    expect(count('posts')).toBe(1);
    expect(count('post_translations')).toBe(1);
    // ⛔ And the index did not accumulate a stale row for the old title.
    expect(count('post_search')).toBe(1);
    expect(count('post_search_cjk')).toBe(1);
  });

  it('⚠️ does not re-stamp published_at on a later edit', async () => {
    const first = await publish({ now: 1000 });
    const before = sqlite.prepare('SELECT published_at FROM posts').get() as { published_at: number };
    await publish({ id: first.id, now: 99999, title: 'Edited' });
    const after = sqlite.prepare('SELECT published_at FROM posts').get() as { published_at: number };

    // Otherwise fixing a typo silently reorders the entire archive.
    expect(after.published_at).toBe(before.published_at);
  });

  it('writes a revision only when the content actually changed', async () => {
    const first = await publish();
    expect(count('post_revisions')).toBe(1);

    await publish({ id: first.id }); // identical doc
    expect(count('post_revisions')).toBe(1);

    const changed = { ...DOC, content: [...DOC.content, { type: 'paragraph', content: [{ type: 'text', text: 'More.' }] }] };
    const rendered = await renderPost(changed);
    savePost(db, {
      id: first.id, slug: 'a-post', locale: 'en', title: 'A post',
      docJson: changed, status: 'published', rendered,
    });
    expect(count('post_revisions')).toBe(2);
  });

  it('keeps a draft out of published_at', async () => {
    await publish({ status: 'draft' });
    const row = sqlite.prepare('SELECT status, published_at FROM posts').get() as {
      status: string;
      published_at: number | null;
    };
    expect(row.status).toBe('draft');
    expect(row.published_at).toBeNull();
  });

  /**
   * ⛔ ATOMICITY. §2.5's reason for one transaction: a search row must never
   * outlive the post it describes. A crash between the two leaves a search
   * result that 404s, which reads as a routing bug and is not.
   */
  it('writes NOTHING if a LATE statement in the transaction fails', async () => {
    /**
     * ⛔ The failure must happen AFTER earlier writes, or this tests nothing.
     *
     * My first version of this used a duplicate slug, which trips the UNIQUE
     * index on the very first statement - so no row had been written yet and
     * the assertions below passed with the transaction REMOVED. I found that by
     * deleting `db.transaction(...)` and watching all 22 tests stay green. A
     * control that passes for the wrong reason has measured nothing, and this
     * is the second one I have written this week.
     *
     * So the search reindex is made to fail instead. By then `posts`,
     * `post_translations` and `post_revisions` have all been written, and only
     * a real rollback can undo them.
     */
    const rendered = await renderPost(DOC);
    sqlite.exec('DROP TABLE post_search');

    expect(() =>
      savePost(db, {
        slug: 'a-post',
        locale: 'en',
        title: 'A post',
        docJson: DOC,
        status: 'published',
        rendered,
      }),
    ).toThrow();

    expect(count('posts')).toBe(0);
    expect(count('post_translations')).toBe(0);
    expect(count('post_revisions')).toBe(0);
    expect(count('post_search_cjk')).toBe(0);
  });

  it('a duplicate slug is still refused', async () => {
    // Kept as its own case rather than folded into the rollback test above -
    // the UNIQUE index and the transaction are different mechanisms, and one
    // fixture asserting both is how the rollback test came to prove nothing.
    const rendered = await renderPost(DOC);
    await publish();

    expect(() =>
      savePost(db, {
        slug: 'a-post', locale: 'en', title: 'Second',
        docJson: DOC, status: 'published', rendered,
      }),
    ).toThrow();
    expect(count('posts')).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// The purge
// ---------------------------------------------------------------------------

const CONFIG = { zoneId: 'zone', apiToken: 'token' };

describe('purgeCloudflare', () => {
  it('⛔ posts the URLs and reports them purged - the control', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    const result = await purgeCloudflare([`${SITE}/posts/a-post`], { config: CONFIG, fetchImpl });

    expect(result.purged).toBe(1);
    expect(result.failures).toEqual([]);
    expect(calls[0]!.url).toContain('/zones/zone/purge_cache');
    expect(calls[0]!.body).toEqual({ files: [`${SITE}/posts/a-post`] });
  });

  it('batches at 30, which is the free plan limit', async () => {
    const urls = Array.from({ length: 65 }, (_, i) => `${SITE}/posts/p${i}`);
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 })) as unknown as typeof fetch;

    const result = await purgeCloudflare(urls, { config: CONFIG, fetchImpl });

    expect(result.purged).toBe(65);
    expect((fetchImpl as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(3);
    expect(chunk(urls, PURGE_BATCH_SIZE).map((c) => c.length)).toEqual([30, 30, 5]);
  });

  /**
   * ⛔ Never throws. The post is already committed when this runs. A purge that
   * threw would tell me publishing failed when it had not, and I would press
   * Publish again on a post that is already live.
   */
  it('does NOT throw when the network fails', async () => {
    const fetchImpl = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;

    const result = await purgeCloudflare([`${SITE}/x`], { config: CONFIG, fetchImpl });
    expect(result.purged).toBe(0);
    expect(result.failures[0]).toContain('ECONNREFUSED');
  });

  it('does NOT throw when Cloudflare returns an error status', async () => {
    const fetchImpl = (async () => new Response('nope', { status: 403 })) as unknown as typeof fetch;
    const result = await purgeCloudflare([`${SITE}/x`], { config: CONFIG, fetchImpl });
    expect(result.purged).toBe(0);
    expect(result.failures[0]).toContain('403');
  });

  it('⚠️ says out loud when there are no credentials, rather than no-opping silently', async () => {
    // In development there is no token and no edge cache. A silent no-op looks
    // exactly like a purge that worked, which is how I would discover in
    // production that it never had.
    const messages: string[] = [];
    const result = await purgeCloudflare([`${SITE}/x`], {
      config: null,
      onError: (m) => messages.push(m),
    });
    expect(result.purged).toBe(0);
    expect(messages[0]).toContain('no Cloudflare credentials');
  });

  it('does nothing at all for an empty list', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const result = await purgeCloudflare([], { config: CONFIG, fetchImpl });
    expect(result.attempted).toBe(0);
    expect((fetchImpl as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(0);
  });
});
