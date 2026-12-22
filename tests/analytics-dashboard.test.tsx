import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../src/db/client';

/**
 * ⭐ #291. /admin/analytics, driven through the whole chain: views are RECORDED by
 * recordView, ROLLED UP by the real rollup, READ by the dashboard queries and RENDERED by
 * the page itself. A fixture typed straight into view_daily would skip the stage where
 * bots are split out — which is the stage the "excluded" control is about.
 */

const state = vi.hoisted(() => ({ db: undefined as Db | undefined }));
vi.mock('@/db/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/db/client')>();
  return { ...real, db: () => state.db! };
});
vi.mock('@/auth/requireAdmin', () => ({
  requireAdmin: async () => undefined,
  NotAuthorisedError: class extends Error {},
}));

const { createClient, openDatabase } = await import('../src/db/client');
const { applyMigrations } = await import('../src/db/migrate');
const { savePost } = await import('../src/db/queries/publish');
const { renderPost } = await import('../src/render/publish');
const { recordView } = await import('../src/analytics/record');
const { rollupDay } = await import('../src/analytics/rollup');
const { utcDay } = await import('../src/analytics/visitor-hash');
const { likePost } = await import('../src/analytics/likes');
const dash = await import('../src/analytics/dashboard');
const { ViewsChart, barPath, niceCeiling } = await import('../src/admin/ViewsChart');
const { default: AnalyticsPage } = await import('../src/app/(admin)/admin/(signed-in)/analytics/page');

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-dash-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
  state.db = db;
  await post('first-post', 'First post');
  await post('second-post', 'Second post');
});
afterEach(() => {
  vi.useRealTimers();
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Words.' }] }] };
async function post(slug: string, title: string) {
  return savePost(db, { slug, locale: 'en', title, docJson: DOC, status: 'published', rendered: await renderPost(DOC), now: 1_700_000_000 });
}

const NOW = Date.UTC(2026, 9, 20, 12) / 1000;
const DAY = 86_400;
const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/149.0 Safari/537.36';
const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

/** `n` distinct readers of `slug` on the day `daysAgo` before NOW, then the real rollup. */
function views(
  slug: string,
  n: number,
  daysAgo = 0,
  over: { ua?: string; referrer?: string | null; country?: string; ipBase?: number } = {},
) {
  const at = NOW - daysAgo * DAY;
  for (let i = 0; i < n; i++) {
    recordView(
      db,
      {
        slug,
        referrer: over.referrer === undefined ? 'https://news.example.org/x?q=secret' : over.referrer,
        // ⚠️ Distinct readers need distinct addresses ACROSS calls too: two calls on one
        // day with the same addresses are the same readers, and are deduplicated.
        ip: `198.51.${100 + (over.ipBase ?? 0)}.${i + 1}`,
        userAgent: over.ua ?? CHROME,
        country: over.country ?? 'GB',
        fetchSite: 'same-origin',
      },
      at,
    );
  }
  rollupDay(db, utcDay(at));
}

describe('the queries', () => {
  it('views over time: every day of the window, zeros included, people and bots apart', () => {
    views('first-post', 3, 0);
    views('first-post', 2, 0, { ua: GOOGLEBOT });
    views('second-post', 1, 2);
    const series = dash.viewsOverTime(db, NOW, 7);
    expect(series).toHaveLength(7);
    expect(series.at(-1)).toEqual({ day: '2026-10-20', views: 3, botViews: 2 });
    expect(series.at(-3)).toEqual({ day: '2026-10-18', views: 1, botViews: 0 });
    expect(series.at(-2)).toEqual({ day: '2026-10-19', views: 0, botViews: 0 });
  });

  it('only the window: a view 8 days ago is outside "last 7"', () => {
    views('first-post', 4, 8);
    expect(dash.viewsOverTime(db, NOW, 7).reduce((n, d) => n + d.views, 0)).toBe(0);
    expect(dash.viewsOverTime(db, NOW, 30).reduce((n, d) => n + d.views, 0)).toBe(4); // the control
  });

  it('top posts, by people only, with their titles', () => {
    views('first-post', 2);
    views('second-post', 5);
    views('first-post', 9, 0, { ua: GOOGLEBOT }); // bots must not lift it
    expect(dash.topPosts(db, NOW, 30)).toEqual([
      { key: 'second-post', label: 'Second post', value: 5 },
      { key: 'first-post', label: 'First post', value: 2 },
    ]);
  });

  it('⛔ referrers are hosts — and no referrer is named as such', () => {
    views('first-post', 2);
    views('second-post', 1, 0, { referrer: null });
    const rows = dash.topReferrers(db, NOW, 30);
    expect(rows.map((r) => [r.label, r.value])).toEqual([
      ['news.example.org', 2],
      ['(none — typed, bookmarked or an app)', 1],
    ]);
    expect(JSON.stringify(rows)).not.toContain('secret');
  });

  it('countries, with XX and T1 named', () => {
    views('first-post', 2, 0, { country: 'T1' });
    views('first-post', 1, 0, { country: '', ipBase: 1 });
    expect(dash.countries(db, NOW, 30).map((r) => r.label)).toEqual(['T1 (Tor)', 'XX (unknown)']);
  });

  it('likes: the total and the most liked', () => {
    const like = (slug: string, ua: string) => likePost(db, { slug, ip: '203.0.113.9', userAgent: ua, fetchSite: 'same-origin' }, NOW);
    like('second-post', 'a');
    like('second-post', 'b');
    like('first-post', 'a');
    expect(dash.likesByPost(db)).toEqual({
      total: 3,
      posts: [
        { key: 'second-post', label: 'Second post', value: 2 },
        { key: 'first-post', label: 'First post', value: 1 },
      ],
    });
  });
});

describe('⛔ "excluded: N" — the control that must not sit at zero', () => {
  it('no views at all says nothing', () => {
    expect(dash.botControl(db, NOW)).toEqual({ state: 'no-data' });
  });

  /** The edges: six days of data is not yet a week; seven is. */
  it('six days of people and no bot is too few to mean anything', () => {
    for (let d = 0; d < 6; d++) views('first-post', 1, d);
    expect(dash.botControl(db, NOW)).toEqual({ state: 'too-few', excluded: 0, daysWithViews: 6 });
  });

  // ⛔ #355. My own screen: one view long ago, then a week in which nobody came.
  it('⛔ an old view and an empty week is not the alarm', async () => {
    views('first-post', 2, 60);
    expect(dash.botControl(db, NOW)).toEqual({ state: 'too-few', excluded: 0, daysWithViews: 0 });
  });

  it('⛔ a gap inside the week counts as a gap, however old the first view is', () => {
    for (const d of [30, 0, 1, 2, 4, 5, 6]) views('first-post', 1, d);
    expect(dash.botControl(db, NOW)).toEqual({ state: 'too-few', excluded: 0, daysWithViews: 6 });
  });

  // Two posts read on one day are one day, not two.
  it('counts days, not rows', () => {
    for (let d = 0; d < 4; d++) { views('first-post', 1, d); views('second-post', 1, d); }
    expect(dash.botControl(db, NOW)).toEqual({ state: 'too-few', excluded: 0, daysWithViews: 4 });
  });

  it('⛔ seven days of people and no bot is the alarm', () => {
    for (let d = 0; d < 7; d++) views('first-post', 1, d);
    expect(dash.botControl(db, NOW)).toEqual({ state: 'silent', excluded: 0 });
  });

  // The control on the alarm: the same week with ONE bot is fine — so "silent" is
  // the zero, not the week.
  it('the same week with one bot is ok', () => {
    for (let d = 0; d < 7; d++) views('first-post', 1, d);
    views('first-post', 1, 3, { ua: GOOGLEBOT });
    expect(dash.botControl(db, NOW)).toEqual({ state: 'ok', excluded: 1 });
  });
});

describe('⛔ sum(country_daily) == view_daily, on the page', () => {
  it('agrees after the real rollup', () => {
    views('first-post', 3, 0, { country: 'GB' });
    views('second-post', 2, 1, { country: 'FR' });
    views('second-post', 2, 1, { ua: GOOGLEBOT });
    expect(dash.countryMismatches(db, NOW, 30)).toEqual([]);
  });

  // The control: a lost country row IS reported, so the empty list above means agreement.
  it('a day the geo path lost rows is named', () => {
    views('first-post', 3, 0, { country: 'GB' });
    sqlite.prepare("UPDATE country_daily SET views = views - 1 WHERE day = '2026-10-20'").run();
    expect(dash.countryMismatches(db, NOW, 30)).toEqual([{ day: '2026-10-20', views: 3, byCountry: 2 }]);
  });
});

describe('the chart', () => {
  it.each([[0, 1], [1, 1], [3, 5], [7, 10], [12, 20], [180, 200], [999, 1000]])('niceCeiling(%i) = %i', (max, top) => {
    expect(niceCeiling(max)).toBe(top);
  });

  it('a bar is rounded at the top and square at the foot', () => {
    expect(barPath(10, 20, 24, 50)).toBe('M10,70V24Q10,20 14,20H30Q34,20 34,24V70Z');
  });

  it('one mark per day with views, a hover target and tooltip for EVERY day, and a table', () => {
    const days = [
      { day: '2026-10-18', views: 0, botViews: 2 },
      { day: '2026-10-19', views: 4, botViews: 0 },
      { day: '2026-10-20', views: 1, botViews: 0 },
    ];
    const html = renderToString(<ViewsChart days={days} />);
    expect(html.match(/class="mark"/g)).toHaveLength(2);
    expect(html.match(/class="hit"/g)).toHaveLength(3);
    expect(html).toContain('18 Oct: 0 views, 2 by bots, excluded');
    expect(html).toContain('20 Oct: 1 view<');
    expect(html).toMatch(/<th scope="row">2026-10-19<\/th><td>4<\/td>/);
    expect(html).not.toMatch(/style="/); // classes only
  });

  it('the chart has its accessible name, and no fractional tick', () => {
    const days = [
      { day: '2026-10-19', views: 3, botViews: 0 },
      { day: '2026-10-20', views: 1, botViews: 0 },
    ];
    const html = renderToString(<ViewsChart days={days} />).replace(/<!-- -->/g, '');
    expect(html).toContain('<title id="views-chart-title">Views per day by people, 19 Oct to 20 Oct</title>');
    // niceCeiling(3) is 5: the ticks are 0 and 5, never 2.5
    expect([...html.matchAll(/class="tick"[^>]*text-anchor="end">([^<]*)</g)].map((m) => m[1])).toEqual(['0', '5']);
  });
});

describe('the page, rendered', () => {
  async function page(days = '30'): Promise<string> {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW * 1000);
    // React separates adjacent text with <!-- -->; a reader sees one string.
    return renderToString(await AnalyticsPage({ searchParams: Promise.resolve({ days }) })).replace(/<!-- -->/g, '');
  }

  it('shows the totals, the excluded count, and the agreement control', async () => {
    views('first-post', 3);
    views('first-post', 2, 0, { ua: GOOGLEBOT });
    const html = await page();
    expect(html).toContain('Views, last 30 days</dt><dd>3</dd>');
    expect(html).toContain('excluded: 2');
    expect(html).toContain('Country totals equal view totals');
    expect(html).not.toContain('No bot has been excluded');
  });

  it('⛔ a silent week puts the alarm on the page', async () => {
    for (let d = 0; d < 7; d++) views('first-post', 1, d);
    const html = await page();
    expect(html).toContain('No bot has been excluded in 7 days');
    expect(html).toContain('class="alarm"');
  });

  it('⛔ #355 a week nobody came says so, and raises nothing', async () => {
    views('first-post', 2, 60);
    const html = await page('90');
    expect(html).toContain('0 of the last 7 days had a view');
    expect(html).not.toContain('No bot has been excluded');
    expect(html).not.toContain('class="alarm"');
  });

  it('an unknown range falls back to 30 days, marked current', async () => {
    const html = await page('9999');
    expect(html).toMatch(/href="\/admin\/analytics\?days=30" aria-current="page"/);
  });
});

/**
 * ⛔ #291's own control: no count ever renders on a public page, as /privacy promises.
 *
 * ⚠️ This walks the IMPORT GRAPH from every public route — the pages a reader sees and
 * the public API — and asserts the dashboard's queries are not reachable. It is the
 * instruction, not the result; the result was read off a running `next start` with a
 * sentinel count in the database (PR #291). The control is the admin page, from which
 * the dashboard IS reachable, so "not reachable" means the walker works.
 */
describe('⛔ no public route can reach the dashboard', () => {
  const ROOT = resolve(__dirname, '..');
  const DASHBOARD = join(ROOT, 'src/analytics/dashboard.ts');

  function resolveImport(from: string, spec: string): string | null {
    const base = spec.startsWith('@/') ? join(ROOT, 'src', spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null;
    if (!base) return null;
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    }
    return null;
  }

  function reachable(entry: string): Set<string> {
    const seen = new Set<string>();
    const stack = [entry];
    while (stack.length > 0) {
      const file = stack.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      const source = readFileSync(file, 'utf8');
      /**
       * Three shapes: `import x from '…'` / `export … from '…'`, a dynamic `import('…')`,
       * and ⛔ a bare side-effect `import '…'` — which my first version missed, found by
       * adding one to /privacy and watching every test here stay green.
       */
      for (const match of source.matchAll(
        /(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+['"]([^'"]+)['"]/gm,
      )) {
        const next = resolveImport(file, match[1] ?? match[2] ?? match[3]!);
        if (next) stack.push(next);
      }
    }
    return seen;
  }

  function filesUnder(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? filesUnder(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
    });
  }

  const publicEntries = [
    ...filesUnder(join(ROOT, 'src/app/(public)')),
    ...filesUnder(join(ROOT, 'src/app/api')).filter((f) => !f.includes(join('api', 'admin'))),
  ];

  it('the control: the admin analytics page reaches it', () => {
    expect(reachable(join(ROOT, 'src/app/(admin)/admin/(signed-in)/analytics/page.tsx')).has(DASHBOARD)).toBe(true);
  });

  it('the walker sees the public side at all', () => {
    expect(publicEntries.length).toBeGreaterThan(20);
    // and it follows @/ imports through them: the like route reaches the likes module
    expect(reachable(join(ROOT, 'src/app/api/like/route.ts')).has(join(ROOT, 'src/analytics/likes.ts'))).toBe(true);
  });

  it.each(publicEntries.map((f) => [f.slice(ROOT.length + 1)]))('%s cannot reach it', (file) => {
    expect(reachable(join(ROOT, file)).has(DASHBOARD)).toBe(false);
  });
});
