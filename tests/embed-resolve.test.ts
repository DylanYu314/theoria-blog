import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import type { Db } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { EMBED_TTL_SECONDS, MAX_EMBEDS_PER_POST, embedUrlsIn, resolveEmbeds } from '../src/embeds/resolve';
import { FetchRefused } from '../src/embeds/guarded-get';
import type { GuardedGetOptions, GuardedResponse } from '../src/embeds/guarded-get';
import { MediaNotConfigured } from '../src/media/r2';
import type { MediaConfig } from '../src/media/r2';

/**
 * ⭐ #245. From a url to what the page will show, against a real database, with the
 * network replaced by a table of answers — so every test can say exactly what was
 * asked for, and the guard itself is tested in embed-guarded-get.test.ts.
 */

const CONFIG: MediaConfig = { accountId: 'a', accessKeyId: 'k', secretAccessKey: 's', bucket: 'media', publicHost: 'img.yoursite.example' };
let JPEG: Buffer;
beforeAll(async () => {
  JPEG = await sharp({ create: { width: 1200, height: 630, channels: 3, background: '#3366cc' } }).jpeg().toBuffer();
});

const ok = (url: string, contentType: string, body: string | Buffer): GuardedResponse => ({
  url,
  status: 200,
  contentType,
  body: typeof body === 'string' ? Buffer.from(body) : body,
  truncated: false,
});

const ARTICLE = 'https://example.org/post';
const ARTICLE_HTML = `<head><meta property="og:title" content="A good article">
  <meta property="og:description" content="About things."><meta property="og:image" content="/card.jpg"></head>`;
const VIDEO = 'https://youtu.be/dQw4w9WgXcQ';

let answers: Record<string, () => GuardedResponse>;
const get = vi.fn<(url: string, options: GuardedGetOptions) => Promise<GuardedResponse>>(async (url) => {
  const answer = answers[url];
  if (!answer) throw new FetchRefused(`no answer for ${url}`);
  return answer();
});
const put = vi.fn<(config: MediaConfig, key: string, body: Buffer, type: string) => Promise<void>>(async () => undefined);
const deps = (over = {}) => ({ get, put, config: () => CONFIG, now: 1_800_000_000, ...over });

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-embed-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
  get.mockClear();
  put.mockClear();
  answers = {
    [ARTICLE]: () => ok(ARTICLE, 'text/html; charset=utf-8', ARTICLE_HTML),
    'https://example.org/card.jpg': () => ok('https://example.org/card.jpg', 'image/jpeg', JPEG),
    'https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ': () =>
      ok('x', 'application/json', JSON.stringify({ title: 'A video', html: '<iframe src="https://www.youtube.com/embed/x"></iframe>' })),
    'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg': () => ok('x', 'image/jpeg', JPEG),
  };
});
afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const rows = () => (sqlite.prepare('SELECT count(*) AS c FROM link_embeds').get() as { c: number }).c;

describe('the stubs bite', () => {
  it('every fetch goes through the injected get, and every write through put', async () => {
    await resolveEmbeds(db, [ARTICLE], deps());
    expect(get.mock.calls.map(([url]) => url)).toEqual([ARTICLE, 'https://example.org/card.jpg']);
    expect(put).toHaveBeenCalledTimes(1);
  });
});

describe('a link becomes a card', () => {
  it('with its title, description and a thumbnail RE-HOSTED as webp on the media host', async () => {
    const { views, notes } = await resolveEmbeds(db, [ARTICLE], deps());
    const view = views.get(ARTICLE)!;
    expect(view).toMatchObject({ kind: 'link', title: 'A good article', description: 'About things.' });
    expect(view.thumbnailUrl).toMatch(/^https:\/\/img\.yoursite\.example\/embeds\/[0-9a-f]{32}-[0-9a-f]{12}\.webp$/);
    const [, key, body, type] = put.mock.calls[0]!;
    expect(key).toMatch(/^embeds\//);
    expect(type).toBe('image/webp');
    expect((await sharp(body).metadata()).width).toBe(640);
    expect(notes).toEqual([]);
  });

  it('is kept, and a second publish within the month fetches nothing', async () => {
    await resolveEmbeds(db, [ARTICLE], deps());
    get.mockClear();
    const { views } = await resolveEmbeds(db, [ARTICLE], deps({ now: 1_800_000_000 + 86_400 }));
    expect(get).not.toHaveBeenCalled();
    expect(views.get(ARTICLE)?.title).toBe('A good article');
  });

  it('after it expires, the next publish fetches it again', async () => {
    await resolveEmbeds(db, [ARTICLE], deps());
    get.mockClear();
    await resolveEmbeds(db, [ARTICLE], deps({ now: 1_800_000_000 + EMBED_TTL_SECONDS + 1 }));
    expect(get).toHaveBeenCalled();
  });
});

describe('YouTube becomes a facade, from the url alone', () => {
  it('no page fetched; the title from oEmbed, and its html NEVER kept', async () => {
    const { views } = await resolveEmbeds(db, [VIDEO], deps());
    expect(views.get(VIDEO)).toEqual({
      url: VIDEO,
      kind: 'youtube',
      videoId: 'dQw4w9WgXcQ',
      title: 'A video',
      description: null,
      siteName: 'YouTube',
      thumbnailUrl: expect.stringMatching(/^https:\/\/img\.yoursite\.example\/embeds\//),
    });
    expect(get.mock.calls.map(([url]) => url)).not.toContain(VIDEO);
    expect(JSON.stringify(sqlite.prepare('SELECT * FROM link_embeds').all())).not.toContain('iframe');
  });
});

describe('when it cannot be fetched, it is a plain link — and says why', () => {
  it('a refused fetch: no card, a note, and nothing stored to repeat the failure for a month', async () => {
    const { views, notes } = await resolveEmbeds(db, ['https://refused.example/'], deps());
    expect(views.size).toBe(0);
    expect(notes).toEqual(['https://refused.example/ is a plain link: no answer for https://refused.example/']);
    expect(rows()).toBe(0);
  });

  it('a pdf is not a page', async () => {
    answers['https://example.org/doc.pdf'] = () => ok('https://example.org/doc.pdf', 'application/pdf', '%PDF');
    const { views, notes } = await resolveEmbeds(db, ['https://example.org/doc.pdf'], deps());
    expect(views.size).toBe(0);
    expect(notes[0]).toContain('application/pdf');
  });

  it('a page with no title is not a card', async () => {
    answers['https://example.org/blank'] = () => ok('https://example.org/blank', 'text/html', '<p>hi</p>');
    expect((await resolveEmbeds(db, ['https://example.org/blank'], deps())).views.size).toBe(0);
  });
});

describe('⛔ a thumbnail is ours or there is none — never the provider’s url', () => {
  it('no R2: a card without a picture, and a note', async () => {
    const { views, notes } = await resolveEmbeds(db, [ARTICLE], deps({ config: () => { throw new MediaNotConfigured(['MEDIA_R2_BUCKET']); } }));
    expect(views.get(ARTICLE)).toMatchObject({ title: 'A good article', thumbnailUrl: null });
    expect(notes[0]).toContain('MEDIA_R2_BUCKET');
  });

  it('a "picture" that is html: no picture', async () => {
    answers['https://example.org/card.jpg'] = () => ok('https://example.org/card.jpg', 'text/html', '<html>');
    const { views, notes } = await resolveEmbeds(db, [ARTICLE], deps());
    expect(views.get(ARTICLE)?.thumbnailUrl).toBeNull();
    expect(notes[0]).toContain('text/html');
  });

  it('an upload that fails: no picture — the card is still a card', async () => {
    const { views } = await resolveEmbeds(db, [ARTICLE], deps({ put: async () => { throw new Error('403'); } }));
    expect(views.get(ARTICLE)).toMatchObject({ title: 'A good article', thumbnailUrl: null });
  });

  it('in every case above, no stored row names a foreign host', async () => {
    await resolveEmbeds(db, [ARTICLE, VIDEO], deps());
    for (const row of sqlite.prepare('SELECT thumbnail_url AS u FROM link_embeds').all() as { u: string | null }[]) {
      expect(row.u === null || row.u.startsWith('https://img.yoursite.example/')).toBe(true);
    }
  });
});

describe('the post as a whole', () => {
  it('finds every embed, nested anywhere, once', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'linkEmbed', attrs: { url: ARTICLE } },
        { type: 'callout', content: [{ type: 'linkEmbed', attrs: { url: VIDEO } }, { type: 'linkEmbed', attrs: { url: ARTICLE } }] },
      ],
    };
    expect(embedUrlsIn(doc)).toEqual([ARTICLE, VIDEO]);
  });

  it(`fetches at most ${MAX_EMBEDS_PER_POST}, and says so`, async () => {
    const urls = Array.from({ length: MAX_EMBEDS_PER_POST + 2 }, (_, i) => `https://refused.example/${i}`);
    const { notes } = await resolveEmbeds(db, urls, deps());
    expect(get).toHaveBeenCalledTimes(MAX_EMBEDS_PER_POST);
    expect(notes.at(-1)).toContain(`only the first ${MAX_EMBEDS_PER_POST}`);
  });
});

describe('the budget for a whole post', () => {
  it('past it, the rest are plain links and the note says how many — cached ones still count', async () => {
    let t = 0;
    const slowGet = vi.fn(async (url: string, options: GuardedGetOptions) => {
      t += 8_000; // each fetch "takes" 8 s on this clock
      return get(url, options);
    });
    await resolveEmbeds(db, [ARTICLE], deps()); // cached before the clock starts
    const urls = [ARTICLE, 'https://refused.example/1', 'https://refused.example/2', 'https://refused.example/3', 'https://refused.example/4'];
    const { views, notes } = await resolveEmbeds(db, urls, deps({ get: slowGet, clock: () => t, budgetMs: 20_000 }));
    expect(views.has(ARTICLE)).toBe(true);
    expect(slowGet).toHaveBeenCalledTimes(3);
    expect(notes.at(-1)).toBe('1 embed was not fetched in time and is a plain link; publishing again fetches the rest');
  });
});

/**
 * ⛔ #279. An SVG goes to librsvg, and a page I link to chooses its own preview image.
 * So what reaches sharp is decided by the FIRST BYTES — and the decode spy proves a
 * refused file never got there, which "it threw" alone would not.
 */
describe('only a raster picture is opened', () => {
  const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
  const decode = vi.fn(async (raster: Buffer) => sharp(raster).resize({ width: 64 }).webp().toBuffer());
  const withPicture = (contentType: string, body: Buffer) => {
    answers['https://example.org/card.jpg'] = () => ok('https://example.org/card.jpg', contentType, body);
  };

  // ⚠️ Braces, not an arrow returning mockClear(): that returns the mock, and vitest
  // calls a function returned from beforeEach as the test's cleanup — with nothing.
  beforeEach(() => {
    decode.mockClear();
  });

  it.each([
    ['an SVG that says it is an SVG', 'image/svg+xml', SVG],
    ['an SVG that says it is a PNG', 'image/png', SVG],
    ['an HTML page that says it is a JPEG', 'image/jpeg', Buffer.from('<!doctype html><title>x</title>')],
    ['eight empty bytes', 'image/png', Buffer.alloc(8)],
  ])('%s is refused before sharp sees it', async (_label, type, body) => {
    withPicture(type, body);
    const { views, notes } = await resolveEmbeds(db, [ARTICLE], deps({ decode }));
    expect(decode).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect(views.get(ARTICLE)).toMatchObject({ title: 'A good article', thumbnailUrl: null });
    expect(notes[0]).toContain('not a JPEG, PNG, GIF, WebP or AVIF');
  });

  /** ⛔ The other direction — every format a real site uses still becomes a thumbnail. */
  it.each(['jpeg', 'png', 'gif', 'webp', 'avif'] as const)('a real %s is opened and re-hosted', async (format) => {
    const body = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#3366cc' } }).toFormat(format).toBuffer();
    withPicture(`image/${format}`, body);
    const { views } = await resolveEmbeds(db, [ARTICLE], deps({ decode }));
    expect(decode).toHaveBeenCalledTimes(1);
    expect(views.get(ARTICLE)?.thumbnailUrl).toMatch(/^https:\/\/img\.yoursite\.example\/embeds\//);
  });
});
