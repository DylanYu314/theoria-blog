// @vitest-environment jsdom
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../src/db/client';

/** ⭐ #289. The beacon, from both ends: the route that records, and the component that sends. */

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
const { POST } = await import('../src/app/api/v/route');
const { ViewBeacon, VISIBLE_MS } = await import('../src/app/(public)/ViewBeacon');

let dir: string;
let sqlite: BetterSqlite3.Database;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-beacon-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  state.db = createClient(path);
  resetLimiters();
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Words.' }] }] };
  savePost(state.db, { slug: 'a-post', locale: 'en', title: 'A', docJson: doc, status: 'published', rendered: await renderPost(doc) });
});
afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const beacon = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request('https://blog.yoursite.example/api/v', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '198.51.100.1', 'user-agent': 'Mozilla/5.0 Chrome/149', 'cf-ipcountry': 'GB', ...headers },
    }),
  );
const views = () => (sqlite.prepare('SELECT count(*) AS c FROM view_unique').get() as { c: number }).c;

describe('the route', () => {
  it('records a view of a published post and answers 204 with nothing in it', async () => {
    const response = await beacon({ slug: 'a-post', referrer: 'https://news.example.org/x' });
    expect([response.status, await response.text()]).toEqual([204, '']);
    expect(views()).toBe(1);
  });

  /** ⛔ The same answer whatever happened — or this asks whether a slug exists. */
  it('a cross-site beacon and a draft’s slug get the SAME 204, and record nothing', async () => {
    const crossSite = await beacon({ slug: 'a-post' }, { 'sec-fetch-site': 'cross-site' });
    const missing = await beacon({ slug: 'no-such-post' });
    expect([crossSite.status, missing.status]).toEqual([204, 204]);
    expect(views()).toBe(0);
  });

  it.each([
    ['not json', 'nope'],
    ['no slug', { referrer: 'x' }],
    ['a slug that is not a slug', { slug: '../etc' }],
  ])('%s is a 400', async (_label, body) => {
    expect((await beacon(body)).status).toBe(400);
  });

  it('a body too big to be a beacon is a 413', async () => {
    expect((await beacon({ slug: 'a-post', referrer: 'x'.repeat(5000) })).status).toBe(413);
  });

  it(`the views bucket: the ${BUCKETS.views.limit + 1}th beacon in an hour is a 429`, async () => {
    for (let i = 0; i < BUCKETS.views.limit; i++) expect((await beacon({ slug: 'a-post' })).status).toBe(204);
    expect((await beacon({ slug: 'a-post' })).status).toBe(429);
  });
});

describe('the component', () => {
  let root: Root | undefined;
  let visibility: DocumentVisibilityState = 'visible';
  const sendBeacon = vi.fn(() => true);

  beforeEach(() => {
    vi.useFakeTimers();
    visibility = 'visible';
    sendBeacon.mockClear();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: sendBeacon });
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    vi.useRealTimers();
  });

  function mount() {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.appendChild(host);
    act(() => {
      root = createRoot(host);
      root.render(<ViewBeacon slug="a-post" />);
    });
  }

  it('sends once, after the post has been visible for 3 s — not before', () => {
    expect(navigator.sendBeacon).toBe(sendBeacon); // the stub is what the component will reach
    mount();
    act(() => vi.advanceTimersByTime(VISIBLE_MS - 1));
    expect(sendBeacon).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    expect(sendBeacon.mock.calls[0]).toEqual(['/api/v', expect.any(Blob)]);
    act(() => vi.advanceTimersByTime(60_000));
    expect(sendBeacon).toHaveBeenCalledTimes(1);
  });

  /** ⛔ Coming back to the tab is the same reader on the same page — not a second view. */
  it('hiding and showing the tab again does not send a second time', () => {
    mount();
    act(() => vi.advanceTimersByTime(VISIBLE_MS));
    for (const next of ['hidden', 'visible'] as const) {
      visibility = next;
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
        vi.advanceTimersByTime(VISIBLE_MS);
      });
    }
    expect(sendBeacon).toHaveBeenCalledTimes(1);
  });

  it('a tab opened in the background never counts until it is looked at', () => {
    visibility = 'hidden';
    mount();
    act(() => vi.advanceTimersByTime(60_000));
    expect(sendBeacon).not.toHaveBeenCalled();
    visibility = 'visible';
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(VISIBLE_MS);
    });
    expect(sendBeacon).toHaveBeenCalledTimes(1);
  });

  it('switching away before 3 s starts the count again', () => {
    mount();
    act(() => vi.advanceTimersByTime(2000));
    visibility = 'hidden';
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(10_000);
    });
    expect(sendBeacon).not.toHaveBeenCalled();
  });

  it('sets no cookie and writes no storage', () => {
    mount();
    act(() => vi.advanceTimersByTime(VISIBLE_MS));
    expect(document.cookie).toBe('');
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });
});
