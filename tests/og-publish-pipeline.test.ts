import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../src/db/client';
import type { MediaConfig } from '../src/media/r2';

/**
 * ⭐ #118. THE PIPELINE, not the part: performPublish → the real renderCard → the
 * real putObject → bytes on a wire → the row → the page's og:image.
 *
 * ⛔ The only thing replaced is WHERE the upload goes: a listener on 127.0.0.1, so the
 * request that would reach R2 can be read — headers and body — which is how #199's
 * missing content-length was found. Everything else is the code that ships.
 */

const state = vi.hoisted(() => ({ db: undefined as Db | undefined, endpoint: '' }));

vi.mock('@/db/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/db/client')>();
  return { ...real, db: () => state.db! };
});
vi.mock('@/media/r2', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/media/r2')>();
  return {
    ...real,
    mediaConfig: (): MediaConfig => ({
      accountId: 'acct',
      accessKeyId: 'key',
      secretAccessKey: 'secret',
      bucket: 'media',
      publicHost: 'img.yoursite.example',
      endpointOverride: state.endpoint,
    }),
  };
});

interface Received {
  method: string;
  path: string;
  type: string | undefined;
  length: string | undefined;
  body: Buffer;
}
const received: Received[] = [];
let status = 200;
const server = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    received.push({
      method: req.method!,
      path: req.url!,
      type: req.headers['content-type'],
      length: req.headers['content-length'],
      body: Buffer.concat(chunks),
    });
    res.statusCode = status;
    res.end();
  });
});

await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
state.endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

/**
 * ⛔ THE ENVIRONMENT, measured 2026-10-19. Importing the sanitiser loads jsdom 30, whose
 * own undici 8 installs itself as the process-wide fetch dispatcher — and under PLAIN
 * node, a fetch that then sets `content-length` (which putObject must, #199) throws
 * `invalid content-length header` before sending a byte.
 *
 * ⭐ Under `next start` it does NOT: the same putObject, from a temporary route, before
 * and after loading the sanitiser, wrote 30,000 bytes with `content-length: 30000`
 * every time, with the dispatcher visibly swapped. Next's fetch is not plain node's.
 *
 * So this file keeps Node's own dispatcher — made by one fetch BEFORE the imports — and
 * puts it back after them, which is what `next start` behaves like. ⚠️ The property is
 * writable but not configurable: it can be reassigned, never deleted. The control below
 * says whether jsdom still does this; the day it stops, that fails and this can go.
 */
const DISPATCHER = Symbol.for('undici.globalDispatcher.1');
await fetch(`${state.endpoint}/warm-up`);
received.length = 0;
const nodeDispatcher = (globalThis as Record<symbol, unknown>)[DISPATCHER];

const { createClient, openDatabase } = await import('../src/db/client');
const { applyMigrations } = await import('../src/db/migrate');
const { performPublish } = await import('../src/publish/perform');
const { getPublishedPost } = await import('../src/db/queries/posts');
const { postMetadata } = await import('../src/seo/metadata');

const jsdomDispatcher = (globalThis as Record<symbol, unknown>)[DISPATCHER];
(globalThis as Record<symbol, unknown>)[DISPATCHER] = nodeDispatcher;

let dir: string;
let sqlite: BetterSqlite3.Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-og-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  state.db = createClient(path);
  received.length = 0;
  status = 200;
});
afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const DOC = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Words.' }] }] });

async function publish(title: string, id?: string, status: 'published' | 'draft' = 'published') {
  const result = await performPublish({ id, slug: 'a-post', title, docJson: DOC, status });
  if (!result.ok) throw new Error(result.error);
  return result;
}

const stored = () => (sqlite.prepare("SELECT og_image_url AS url FROM posts WHERE slug = 'a-post'").get() as { url: string | null }).url;

const { saveMachineTranslation, translationOf } = await import('../src/db/queries/translations');
const { performReview } = await import('../src/translate/review');
const { renderPost } = await import('../src/render/publish');
const { refreshTranslationCard } = await import('../src/og/translation-card');
const cloudflare = await import('../src/lib/cloudflare');
const { rowUrls } = await import('../src/media/row-urls');
const { cardDate, cardKey, uncoveredCharacters } = await import('../src/og/card');

describe('the environment this file runs in', () => {
  it('control: jsdom really did replace the dispatcher, so putting it back is needed', () => {
    expect(jsdomDispatcher).not.toBe(nodeDispatcher);
    expect((jsdomDispatcher as { constructor?: { name?: string } } | undefined)?.constructor?.name).toBe('Dispatcher1Wrapper');
  });
});

describe('publishing makes the card, and the page names it', () => {
  it('a real 1200×630 PNG goes out, with its length, to an og/ key — and the page says where', async () => {
    const result = await publish('数学笔记：线性代数');
    expect(received).toHaveLength(1);
    const put = received[0]!;
    expect(put.method).toBe('PUT');
    expect(put.path).toMatch(new RegExp(`^/media/og/${result.id}-[0-9a-f]{16}\\.png$`));
    expect(put.type).toBe('image/png');
    // ⚠️ The length arrives and matches the bytes. This does NOT guard #199: under plain
    // node, fetch adds content-length by itself — deleting putObject's header leaves this
    // green (measured). Only `next start` sends chunked without it; see variants-check.
    expect(put.length).toBe(String(put.body.byteLength));
    const meta = await sharp(put.body).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['png', 1200, 630]);

    const url = stored();
    expect(url).toBe(`https://img.yoursite.example${put.path.replace(/^\/media/, '')}`);
    const page = postMetadata({ post: getPublishedPost(state.db!, 'a-post')!, origin: 'https://blog.yoursite.example', imageUrl: getPublishedPost(state.db!, 'a-post')!.ogImageUrl ?? undefined });
    expect(page.openGraph.images).toEqual([url]);
    expect(page.twitter.card).toBe('summary_large_image');
    expect(result.cardNote).toBeUndefined();
  });

  it('re-publishing the same title writes nothing; a new title writes a new card and moves the url', async () => {
    const first = await publish('Old title');
    const firstUrl = stored();
    await publish('Old title', first.id);
    expect(received).toHaveLength(1);

    await publish('New title', first.id);
    expect(received).toHaveLength(2);
    expect(stored()).not.toBe(firstUrl);
    expect(stored()).toMatch(/^https:\/\/img\.yoursite\.example\/og\//);
  });
});

describe('when there can be no card, the post still publishes and is told why', () => {
  /** ⛔ R2 refusing must not fail the publish — the post is committed by then. */
  it('R2 refusing: published, no card, and the note says what R2 said', async () => {
    status = 403;
    const result = await publish('Folders');
    expect(result.status).toBe('published');
    expect(result.cardNote).toContain('403');
    expect(stored()).toBeNull();
  });

  it('a stale card is CLEARED when the new title cannot have one', async () => {
    const first = await publish('Folders');
    expect(stored()).not.toBeNull();
    const result = await publish('Ancient 𠀀', first.id);
    expect(stored()).toBeNull();
    expect(result.cardNote).toContain('𠀀');
    // and the page goes back to the honest small card
    expect(postMetadata({ post: getPublishedPost(state.db!, 'a-post')!, origin: 'https://blog.yoursite.example' }).twitter.card).toBe('summary');
  });

  it('a draft makes no card and no note — there is nothing to preview yet', async () => {
    const result = await publish('Folders', undefined, 'draft');
    expect(received).toHaveLength(0);
    expect(result.cardNote).toBeUndefined();
  });
});

/** ⭐ #349. The same pipe, for the Chinese. */
describe('the card of a translation', () => {
  const chinese = () => (sqlite.prepare("SELECT og_image_url AS url FROM post_translations WHERE locale = 'zh'").get() as { url: string | null }).url;
  async function machine(id: string, title = '苹果') {
    const docJson = JSON.parse(DOC) as never;
    saveMachineTranslation(state.db!, { postId: id, locale: 'zh', title, summary: '', docJson, rendered: await renderPost(docJson), sourceRevisionId: null, problems: [], replace: null }, 1);
  }
  const review = (id: string, title: string, publish = true) => {
    const zh = translationOf(state.db!, id, 'zh')!;
    return performReview(state.db!, { postId: id, version: zh.version, stood: zh.status, title, summary: '', docJson: zh.docJson, publish, caughtUpTo: null, problemBlocks: [] }, 2);
  };

  it('⛔ none while nobody has read it; one of its own once I have, and the Chinese page names it', async () => {
    const { id } = await publish('Apples');
    await machine(id);
    expect(await review(id, '苹果们', false)).toMatchObject({ ok: true });
    await publish('Apples again', id);
    expect(chinese()).toBeNull();
    const before = received.length;

    expect(await review(id, '苹果')).toMatchObject({ ok: true });
    expect(received).toHaveLength(before + 1);
    expect(received.at(-1)!.type).toBe('image/png');
    expect(chinese()).toBe(`https://img.yoursite.example${received.at(-1)!.path.replace(/^\/media/, '')}`);
    expect(chinese()).not.toBe(stored());
    expect(getPublishedPost(state.db!, 'a-post', 'zh')!.ogImageUrl).toBe(chinese());
    expect(getPublishedPost(state.db!, 'a-post')!.ogImageUrl).toBe(stored());
  });

  it('⛔ a title the font cannot draw gives no card and says so, never blanks, and drops the old one', async () => {
    const { id } = await publish('Apples');
    await machine(id);
    await review(id, '苹果');
    expect(chinese()).not.toBeNull();
    expect(await review(id, '𠀀')).toMatchObject({ ok: true, cardNote: expect.stringContaining('𠀀') });
    expect(chinese()).toBeNull();
  });

  it('publishing the post makes it, when the Chinese was read before the post was out', async () => {
    const { id } = await publish('Apples', undefined, 'draft');
    await machine(id);
    await review(id, '苹果');
    expect(chinese()).toBeNull();
    await publish('Apples', id);
    expect(chinese()).toMatch(/\/og\//);
  });

  it('⛔ and says why when it cannot', async () => {
    const { id } = await publish('Apples', undefined, 'draft');
    await machine(id);
    await review(id, '𠀀');
    expect(await publish('Apples', id)).toMatchObject({ ok: true, cardNote: expect.stringMatching(/Chinese.*𠀀/) });
    expect(chinese()).toBeNull();
  });

  it('⛔ a slow upload does not put the old title back over a newer card', async () => {
    const { id } = await publish('Apples');
    await machine(id);
    await review(id, '旧');
    sqlite.prepare("UPDATE post_translations SET og_image_url = NULL WHERE locale = 'zh'").run();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const slow = refreshTranslationCard(state.db!, id, 'zh', { put: () => held });
    await review(id, '新');
    const newer = chinese();
    expect(newer).toMatch(/\/og\//);
    release();
    // The control: the slow one did finish, with a card of its own.
    expect((await slow)!.url).not.toBe(newer);
    expect(chinese()).toBe(newer);
  });

  it('⛔ is stored BEFORE the purge, or the edge keeps a page without it for an hour', async () => {
    const { id } = await publish('Apples');
    await machine(id);
    const atPurge: (string | null)[] = [];
    const spy = vi.spyOn(cloudflare, 'purgeCloudflare').mockImplementation(async (urls) => {
      atPurge.push(chinese());
      return { attempted: urls.length, purged: urls.length, failures: [] };
    });
    await review(id, '苹果');
    spy.mockRestore();
    expect(chinese()).toMatch(/\/og\//);
    expect(atPurge).toEqual([chinese()]);
  });

  it('⛔ the sweep, which deletes, is told about both', async () => {
    const { id } = await publish('Apples');
    await machine(id);
    await review(id, '苹果');
    sqlite.prepare("INSERT INTO link_embeds (url_hash, url, kind, thumbnail_url, expires_at) VALUES ('h', 'u', 'link', 'https://img.yoursite.example/embeds/a.png', 1)").run();
    expect(rowUrls(sqlite).sort()).toEqual([stored()!, chinese()!, 'https://img.yoursite.example/embeds/a.png'].sort());
  });

  it('the date on it is Chinese, so a change of language is another picture', () => {
    expect(cardDate(1_790_000_000, 'zh')).toMatch(/^2026年9月\d+日$/);
    expect(uncoveredCharacters('0123456789年月日')).toEqual([]);
    // ⛔ The English key is what it was: another would redraw every card there is.
    expect(cardKey('P', { title: 'T', publishedAt: 1_790_000_000 })).toBe('og/P-6787c8f2c2b3f095.png');
  });
});
