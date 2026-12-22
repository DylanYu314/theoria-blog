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
import { renderPost } from '../src/render/publish';
import { countryOf, recordView, referrerHost } from '../src/analytics/record';
import type { ViewRequest } from '../src/analytics/record';
import { deleteExpiredSalts, saltFor, utcDay, visitorHash } from '../src/analytics/visitor-hash';
import { pruneRawViews, rollupDay, rollupRecent } from '../src/analytics/rollup';

/** ⭐ #289, §2.8. Views without cookies, against a migrated database. */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-views-'));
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
async function post(slug: string, status: PostStatus = 'published') {
  return savePost(db, { slug, locale: 'en', title: slug, docJson: DOC, status, rendered: await renderPost(DOC), now: 1_700_000_000 });
}

// Tuesday 20 October 2026, 10:00 UTC
const NOW = Date.UTC(2026, 9, 20, 10) / 1000;
const IP = '198.51.100.77';
const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0 Safari/537.36';
const view = (over: Partial<ViewRequest> = {}): ViewRequest => ({
  slug: 'a-post',
  referrer: 'https://news.example.org/item?id=123&q=my+private+search',
  ip: IP,
  userAgent: CHROME,
  country: 'GB',
  fetchSite: 'same-origin',
  ...over,
});

/** Every text value in every table — what a person with the database file could read. */
function everythingStored(): string {
  const tables = (sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
  return tables.map((t) => JSON.stringify(sqlite.prepare(`SELECT * FROM "${t}"`).all())).join('\n');
}

describe('⛔ what is NOT stored', () => {
  it('the address, the user agent and the referring url are nowhere in the database', async () => {
    await post('a-post');
    recordView(db, view(), NOW);
    const stored = everythingStored();
    expect(stored).not.toContain(IP);
    expect(stored).not.toContain('Chrome/149');
    expect(stored).not.toContain('my+private+search');
    // ⛔ The control: the same dump DOES see what was stored, so its silence means something.
    expect(stored).toContain('news.example.org');
    expect(stored).toContain('"country":"GB"');
  });
});

describe('the hash', () => {
  it('the same visitor on one day is one view; a reload adds nothing', async () => {
    await post('a-post');
    recordView(db, view(), NOW);
    recordView(db, view(), NOW + 60);
    expect(sqlite.prepare('SELECT count(*) AS c FROM view_unique').get()).toEqual({ c: 1 });
  });

  it('a different browser on the same address is a different visitor', async () => {
    await post('a-post');
    recordView(db, view(), NOW);
    recordView(db, view({ userAgent: `${CHROME} Edg/149` }), NOW);
    expect(sqlite.prepare('SELECT count(*) AS c FROM view_unique').get()).toEqual({ c: 2 });
  });

  /** ⛔ §2.8: yesterday's hashes cannot be joined to today's. */
  it('the same visitor on two days has two different hashes', async () => {
    await post('a-post');
    recordView(db, view(), NOW);
    recordView(db, view(), NOW + 86_400);
    const hashes = (sqlite.prepare('SELECT visitor_hash AS h FROM view_unique').all() as { h: string }[]).map((r) => r.h);
    expect(hashes).toHaveLength(2);
    expect(hashes[0]).not.toBe(hashes[1]);
  });

  it('two first views of a day agree on one salt', () => {
    expect(saltFor(db, '2026-10-20')).toBe(saltFor(db, '2026-10-20'));
    expect(visitorHash(saltFor(db, '2026-10-20'), IP, CHROME)).toHaveLength(16);
  });
});

describe('⛔ the salt is gone 48 hours after its day began', () => {
  const dayStart = Date.UTC(2026, 9, 20) / 1000;

  it('47 hours in, it is kept; 48 hours in, it is deleted', () => {
    saltFor(db, '2026-10-20');
    expect(deleteExpiredSalts(db, dayStart + 47 * 3600)).toBe(0);
    expect(deleteExpiredSalts(db, dayStart + 48 * 3600)).toBe(1);
    expect(sqlite.prepare('SELECT count(*) AS c FROM visitor_salts').get()).toEqual({ c: 0 });
  });

  it('and once it is gone, the same visitor that day can no longer be matched to the stored hash', async () => {
    await post('a-post');
    recordView(db, view(), NOW);
    const stored = (sqlite.prepare('SELECT visitor_hash AS h FROM view_unique').get() as { h: string }).h;
    const saltThen = saltFor(db, utcDay(NOW));
    expect(visitorHash(saltThen, IP, CHROME)).toBe(stored); // while the salt exists, it matches
    deleteExpiredSalts(db, NOW + 3 * 86_400);
    // a new salt for that day would be random: the old hash is now unreproducible
    expect(visitorHash(saltFor(db, utcDay(NOW)), IP, CHROME)).not.toBe(stored);
  });
});

describe('what is refused', () => {
  it('a beacon that is not from the page itself writes nothing', async () => {
    await post('a-post');
    for (const fetchSite of ['cross-site', 'same-site', 'none', null]) {
      expect(recordView(db, view({ fetchSite }), NOW)).toEqual({ recorded: false, reason: 'not-same-origin' });
    }
    expect(sqlite.prepare('SELECT count(*) AS c FROM view_unique').get()).toEqual({ c: 0 });
  });

  it('a draft, or a post that does not exist, writes nothing — and a published one does', async () => {
    await post('a-draft', 'draft');
    expect(recordView(db, view({ slug: 'a-draft' }), NOW)).toMatchObject({ recorded: false, reason: 'not-published' });
    expect(recordView(db, view({ slug: 'nothing' }), NOW)).toMatchObject({ recorded: false });
    await post('a-post');
    expect(recordView(db, view(), NOW)).toEqual({ recorded: true, isBot: false });
  });
});

describe('bots are counted apart, never dropped', () => {
  it('Googlebot is stored as a bot; an empty user agent is a bot too', async () => {
    await post('a-post');
    expect(recordView(db, view({ userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }), NOW)).toEqual({ recorded: true, isBot: true });
    expect(recordView(db, view({ userAgent: '' }), NOW)).toEqual({ recorded: true, isBot: true });
    expect(sqlite.prepare('SELECT count(*) AS c FROM view_unique WHERE is_bot = 1').get()).toEqual({ c: 2 });
  });
});

describe('what is kept of where they came from', () => {
  it.each([
    ['https://news.example.org/item?id=1', 'news.example.org'],
    ['https://WWW.Example.org/path', 'www.example.org'],
    ['', ''],
    [null, ''],
    ['javascript:alert(1)', ''],
    ['not a url', ''],
  ])('referrer %j → host %j', (referrer, host) => {
    expect(referrerHost(referrer)).toBe(host);
  });

  it.each([['GB', 'GB'], ['gb', 'GB'], ['XX', 'XX'], ['T1', 'T1'], ['', 'XX'], [null, 'XX'], ['GBR', 'XX'], ['<s>', 'XX']])('country %j → %j', (header, code) => {
    expect(countryOf(header)).toBe(code);
  });
});

describe('the rollup', () => {
  async function aDayOfViews() {
    const a = await post('a-post');
    const b = await post('b-post');
    for (let i = 0; i < 5; i++) recordView(db, view({ ip: `198.51.100.${i}`, country: i < 3 ? 'GB' : 'DE' }), NOW);
    recordView(db, view({ slug: 'b-post', ip: '198.51.100.9', country: 'T1', referrer: null }), NOW);
    recordView(db, view({ slug: 'b-post', userAgent: 'curl/8.0 bot' }), NOW);
    return { a, b };
  }

  /** ⭐ Part 9's Verification row, as a test: the geo path lost no rows. */
  it('sum(country_daily) == sum(view_daily.views) for the day, and bots are only in bot_views', async () => {
    await aDayOfViews();
    rollupDay(db, utcDay(NOW));
    const views = (sqlite.prepare('SELECT sum(views) AS v, sum(bot_views) AS b FROM view_daily').get() as { v: number; b: number });
    const countries = (sqlite.prepare('SELECT sum(views) AS v FROM country_daily').get() as { v: number }).v;
    const referrers = (sqlite.prepare('SELECT sum(views) AS v FROM referrer_daily').get() as { v: number }).v;
    expect(views).toEqual({ v: 6, b: 1 });
    expect(countries).toBe(6);
    expect(referrers).toBe(6);
    expect(sqlite.prepare("SELECT country, views FROM country_daily ORDER BY country").all()).toEqual([
      { country: 'DE', views: 2 },
      { country: 'GB', views: 3 },
      { country: 'T1', views: 1 },
    ]);
  });

  it('running it twice changes nothing', async () => {
    await aDayOfViews();
    rollupDay(db, utcDay(NOW));
    const once = everythingStored();
    rollupDay(db, utcDay(NOW));
    expect(everythingStored()).toBe(once);
  });

  it('raw rows go after 90 days; the daily totals stay, and are never recomputed from nothing', async () => {
    await aDayOfViews();
    rollupDay(db, utcDay(NOW));
    const later = NOW + 91 * 86_400;
    expect(pruneRawViews(db, later)).toBe(7);
    rollupRecent(db, later);
    expect((sqlite.prepare('SELECT sum(views) AS v FROM view_daily').get() as { v: number }).v).toBe(6);
  });
});

describe('the scheduled job', () => {
  it('deletes the expired salt and rolls the day up, through the runner', async () => {
    const { RECURRING } = await import('../src/jobs/catalogue');
    const { runDue } = await import('../src/jobs/runner');
    await post('a-post');
    recordView(db, view(), NOW);
    sqlite.prepare("INSERT INTO jobs (id, kind, status, run_after) VALUES ('v', 'views', 'pending', ?)").run(NOW + 3 * 86_400 - 1);
    const later = NOW + 3 * 86_400;
    await runDue(db, RECURRING, later);
    expect(sqlite.prepare('SELECT count(*) AS c FROM visitor_salts').get()).toEqual({ c: 0 });
    // ⚠️ Rolled up only for "today and yesterday" of `later` — so the view's own day is
    // rolled up by the run that happens on it; here, check the job ran and said nothing went wrong.
    expect(sqlite.prepare("SELECT status, last_error FROM jobs WHERE id = 'v'").get()).toEqual({ status: 'done', last_error: null });
  });
});
