import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../src/db/client';

/** ⭐ #290. Likes without cookies, against a migrated database — the logic and the route. */

const state = vi.hoisted(() => ({ db: undefined as Db | undefined }));
vi.mock('@/db/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/db/client')>();
  return { ...real, db: () => state.db! };
});

const { createClient, openDatabase } = await import('../src/db/client');
const { applyMigrations } = await import('../src/db/migrate');
const { savePost } = await import('../src/db/queries/publish');
const { renderPost } = await import('../src/render/publish');
const { resetLimiters, BUCKETS } = await import('../src/lib/rate-limit');
const { LIKE_EPOCH_SECONDS, deleteExpiredLikeSalts, likeEpoch, likePost, likeSaltFor, likeState } = await import(
  '../src/analytics/likes'
);
const { visitorHash } = await import('../src/analytics/visitor-hash');
const { GET, POST } = await import('../src/app/api/like/route');
const { RECURRING } = await import('../src/jobs/catalogue');
const { ensureScheduled, runDue } = await import('../src/jobs/runner');

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-likes-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
  state.db = db;
  resetLimiters();
  await post('a-post');
});
afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Words.' }] }] };
async function post(slug: string, status: 'published' | 'draft' = 'published') {
  return savePost(db, { slug, locale: 'en', title: slug, docJson: DOC, status, rendered: await renderPost(DOC), now: 1_700_000_000 });
}

const NOW = Date.UTC(2026, 9, 20, 10) / 1000;
const IP = '198.51.100.77';
const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0 Safari/537.36';
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
const like = (over: Partial<Parameters<typeof likePost>[1]> = {}, now = NOW) =>
  likePost(db, { slug: 'a-post', ip: IP, userAgent: CHROME, fetchSite: 'same-origin', ...over }, now);
const rows = (table: string) => (sqlite.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c;

function everythingStored(): string {
  const tables = (sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
  return tables.map((t) => JSON.stringify(sqlite.prepare(`SELECT * FROM "${t}"`).all())).join('\n');
}

describe('⛔ what is NOT stored', () => {
  it('the address and the user agent are nowhere in the database', () => {
    expect(like()).toEqual({ ok: true, count: 1, liked: true });
    const stored = everythingStored();
    expect(stored).not.toContain(IP);
    expect(stored).not.toContain('Chrome/149');
    // ⛔ The control: the dump does see the like, so its silence about the rest means something.
    expect(rows('likes')).toBe(1);
    expect(stored).toContain('"epoch":' + likeEpoch(NOW));
  });
});

describe('one like per visitor, per post, per epoch', () => {
  it('liking twice counts once', () => {
    like();
    expect(like()).toEqual({ ok: true, count: 1, liked: true });
    expect(rows('likes')).toBe(1);
  });

  // The control on the line above: a different visitor DOES add one, so "once" is the rule
  // and not a table that can only ever hold one row.
  it('another browser on the same address is another like', () => {
    like();
    expect(like({ userAgent: FIREFOX })).toEqual({ ok: true, count: 2, liked: true });
  });

  it('the same visitor in the NEXT epoch can like again', () => {
    like();
    expect(like({}, NOW + LIKE_EPOCH_SECONDS)).toEqual({ ok: true, count: 2, liked: true });
  });

  it('two posts are counted apart', async () => {
    await post('b-post');
    like();
    expect(like({ slug: 'b-post' })).toEqual({ ok: true, count: 1, liked: true });
  });
});

describe('what is refused', () => {
  it('a like that is not from the page itself writes nothing', () => {
    for (const fetchSite of ['cross-site', 'same-site', 'none', null]) {
      expect(like({ fetchSite })).toEqual({ ok: false, reason: 'not-same-origin' });
    }
    expect(rows('likes')).toBe(0);
  });

  it('a draft and a missing post are refused alike — and a published one is not', async () => {
    await post('a-draft', 'draft');
    expect(like({ slug: 'a-draft' })).toEqual({ ok: false, reason: 'not-published' });
    expect(like({ slug: 'no-such-post' })).toEqual({ ok: false, reason: 'not-published' });
    expect(rows('likes')).toBe(0);
    expect(like().ok).toBe(true); // the control
  });
});

describe('the state a reader sees', () => {
  it('the count, and whether THIS visitor has liked it', () => {
    like();
    expect(likeState(db, { slug: 'a-post', ip: IP, userAgent: CHROME }, NOW)).toEqual({ count: 1, liked: true });
    expect(likeState(db, { slug: 'a-post', ip: IP, userAgent: FIREFOX }, NOW)).toEqual({ count: 1, liked: false });
  });

  it('⛔ reading never creates a salt — asking is not liking', () => {
    expect(likeState(db, { slug: 'a-post', ip: IP, userAgent: CHROME }, NOW)).toEqual({ count: 0, liked: false });
    expect(rows('like_salts')).toBe(0);
    like(); // the control: a like does create one
    expect(rows('like_salts')).toBe(1);
  });

  it('a draft has no state at all', async () => {
    await post('a-draft', 'draft');
    expect(likeState(db, { slug: 'a-draft', ip: IP, userAgent: CHROME }, NOW)).toBeNull();
  });
});

describe('⛔ an epoch’s salt is gone when the epoch ends', () => {
  const epochStart = likeEpoch(NOW) * LIKE_EPOCH_SECONDS;

  it('the last second of the epoch keeps it; the first second of the next deletes it', () => {
    likeSaltFor(db, likeEpoch(NOW));
    expect(deleteExpiredLikeSalts(db, epochStart + LIKE_EPOCH_SECONDS - 1)).toBe(0);
    expect(deleteExpiredLikeSalts(db, epochStart + LIKE_EPOCH_SECONDS)).toBe(1);
    expect(rows('like_salts')).toBe(0);
  });

  it('and after that the stored hash can no longer be matched to the visitor', () => {
    like();
    const stored = (sqlite.prepare('SELECT visitor_hash AS h FROM likes').get() as { h: string }).h;
    expect(visitorHash(likeSaltFor(db, likeEpoch(NOW)), IP, CHROME)).toBe(stored); // while the salt exists
    deleteExpiredLikeSalts(db, NOW + LIKE_EPOCH_SECONDS);
    expect(visitorHash(likeSaltFor(db, likeEpoch(NOW)), IP, CHROME)).not.toBe(stored);
    // ⚠️ and the like itself is still counted: the rows become a count, nothing more.
    expect(rows('likes')).toBe(1);
  });

  it('⭐ the hourly job deletes it, through the runner', async () => {
    likeSaltFor(db, likeEpoch(NOW));
    ensureScheduled(db, RECURRING, NOW);
    await runDue(db, RECURRING, NOW + LIKE_EPOCH_SECONDS + 3600);
    expect(rows('like_salts')).toBe(0);
  });
});

describe('the route', () => {
  const headers = (over: Record<string, string> = {}) => ({
    'sec-fetch-site': 'same-origin',
    'cf-connecting-ip': IP,
    'user-agent': CHROME,
    ...over,
  });
  const postLike = (body: unknown, over: Record<string, string> = {}) =>
    POST(
      new Request('https://blog.yoursite.example/api/like', {
        method: 'POST',
        body: typeof body === 'string' ? body : JSON.stringify(body),
        headers: headers(over),
      }),
    );
  const getLike = (slug: string, over: Record<string, string> = {}) =>
    GET(new Request(`https://blog.yoursite.example/api/like?slug=${encodeURIComponent(slug)}`, { headers: headers(over) }));

  it('a like answers the new count, and a read afterwards agrees', async () => {
    const liked = await postLike({ slug: 'a-post' });
    expect(liked.status).toBe(200);
    expect(await liked.json()).toEqual({ count: 1, liked: true });
    const read = await getLike('a-post');
    expect(await read.json()).toEqual({ count: 1, liked: true });
  });

  /** ⛔ The count must never be cacheable: the page around it is edge-cached for an hour. */
  it('⛔ every answer is no-store — a count, a like, and a refusal', async () => {
    const answers = [await getLike('a-post'), await postLike({ slug: 'a-post' }), await getLike('no-such-post')];
    expect(answers.map((r) => r.headers.get('cache-control'))).toEqual(['no-store', 'no-store', 'no-store']);
  });

  it('⛔ a draft and a missing slug get the SAME answer, for a read and for a like', async () => {
    await post('a-draft', 'draft');
    const answers = [await getLike('a-draft'), await getLike('no-such-post'), await postLike({ slug: 'a-draft' }), await postLike({ slug: 'no-such-post' })];
    const bodies = await Promise.all(answers.map((r) => r.text()));
    expect(answers.map((r) => r.status)).toEqual([404, 404, 404, 404]);
    expect(new Set(bodies).size).toBe(1);
  });

  it('⛔ another site is refused, and says why', async () => {
    const fromElsewhere = await postLike({ slug: 'a-post' }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' });
    expect(fromElsewhere.status).toBe(403);
    expect((await fromElsewhere.json()).reason).toMatch(/cross-origin request from https:\/\/evil\.example/);
    // a script that is not a browser: no Origin, and no same-origin Sec-Fetch-Site
    const script = await postLike({ slug: 'a-post' }, { 'sec-fetch-site': 'none' });
    expect(script.status).toBe(403);
    expect(rows('likes')).toBe(0);
  });

  it.each([
    ['not json', 'nope'],
    ['no slug', {}],
    ['a slug that is not a slug', { slug: '../etc' }],
  ])('%s is a 400', async (_label, body) => {
    expect((await postLike(body)).status).toBe(400);
  });

  it(`the likes bucket: the ${BUCKETS.likes.limit + 1}th like in an hour is a 429`, async () => {
    for (let i = 0; i < BUCKETS.likes.limit; i++) expect((await postLike({ slug: 'a-post' })).status).toBe(200);
    expect((await postLike({ slug: 'a-post' })).status).toBe(429);
  });

  // ⛔ And reading is a different bucket: a reader who has used every like can still see counts.
  it('reading counts does not spend the likes bucket', async () => {
    for (let i = 0; i < BUCKETS.likes.limit; i++) await postLike({ slug: 'a-post' });
    expect((await getLike('a-post')).status).toBe(200);
  });
});
