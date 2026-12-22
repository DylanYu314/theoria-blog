import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../src/db/client';

/** ⭐ #319. Secret preview links: the token, its refusals, and the page. */

const state = vi.hoisted(() => ({ db: undefined as Db | undefined }));
vi.mock('@/db/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/db/client')>();
  return { ...real, db: () => state.db! };
});

const { createClient, openDatabase } = await import('../src/db/client');
const { applyMigrations } = await import('../src/db/migrate');
const { savePost } = await import('../src/db/queries/publish');
const { deletePostPermanently } = await import('../src/db/queries/delete-post');
const { renderPost } = await import('../src/render/publish');
const links = await import('../src/db/queries/preview-links');
const page = await import('../src/app/(public)/preview/[token]/page');

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
let postId: string;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-preview-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
  state.db = db;
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Draft words nobody has read.' }] }] };
  postId = savePost(db, { slug: 'a-draft', locale: 'en', title: 'A draft', docJson: doc, status: 'draft', rendered: await renderPost(doc), now: T0 }).id;
});
afterEach(() => {
  vi.useRealTimers();
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const T0 = 1_800_000_000;
const flip = (token: string) => token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A');

describe('the token', () => {
  it('is 32 random bytes, and only its hash is stored', () => {
    const made = links.createPreviewLink(db, postId, T0)!;
    expect(made.token).toMatch(links.TOKEN_PATTERN);
    const stored = JSON.stringify(sqlite.prepare('SELECT * FROM preview_links').all());
    expect(stored).not.toContain(made.token);
    expect(stored).toContain(links.hashToken(made.token)); // the control: the dump sees the row
  });

  it('two links are two different tokens', () => {
    expect(links.createPreviewLink(db, postId, T0)!.token).not.toBe(links.createPreviewLink(db, postId, T0)!.token);
  });

  it('a post that does not exist gets no link', () => {
    expect(links.createPreviewLink(db, '01NOSUCHPOST', T0)).toBeNull();
  });
});

describe('⛔ every refusal is the same null — and a good token is not refused', () => {
  it('a fresh link opens the DRAFT', () => {
    const { token } = links.createPreviewLink(db, postId, T0)!;
    expect(links.resolvePreview(db, token, T0 + 1)).toMatchObject({ title: 'A draft', status: 'draft' });
  });

  it('one character changed', () => {
    const { token } = links.createPreviewLink(db, postId, T0)!;
    expect(links.resolvePreview(db, flip(token), T0 + 1)).toBeNull();
    expect(links.resolvePreview(db, token, T0 + 1)).not.toBeNull(); // the control
  });

  it('revoked', () => {
    const { id, token } = links.createPreviewLink(db, postId, T0)!;
    expect(links.revokePreviewLink(db, id, T0 + 5)).toBe(true);
    expect(links.resolvePreview(db, token, T0 + 6)).toBeNull();
    expect(links.revokePreviewLink(db, id, T0 + 7)).toBe(false); // revoking twice changes nothing
  });

  it('expired: the last second works, the expiry second does not', () => {
    const { token, expiresAt } = links.createPreviewLink(db, postId, T0)!;
    expect(expiresAt - T0).toBe(7 * 86_400);
    expect(links.resolvePreview(db, token, expiresAt - 1)).not.toBeNull();
    expect(links.resolvePreview(db, token, expiresAt)).toBeNull();
  });

  it('the post deleted: the link goes with it', () => {
    const { token } = links.createPreviewLink(db, postId, T0)!;
    deletePostPermanently(db, postId);
    expect(links.resolvePreview(db, token, T0 + 1)).toBeNull();
    expect(sqlite.prepare('SELECT count(*) AS c FROM preview_links').get()).toEqual({ c: 0 });
  });

  it.each([['empty', ''], ['too short', 'abc'], ['not base64url', '!'.repeat(43)]])('a malformed token: %s', (_l, token) => {
    links.createPreviewLink(db, postId, T0);
    expect(links.resolvePreview(db, token, T0 + 1)).toBeNull();
  });

  it('one revoked link leaves the others working', () => {
    const a = links.createPreviewLink(db, postId, T0)!;
    const b = links.createPreviewLink(db, postId, T0 + 1)!;
    links.revokePreviewLink(db, a.id, T0 + 2);
    expect(links.resolvePreview(db, b.token, T0 + 3)).not.toBeNull();
    expect(links.activePreviewLinks(db, postId, T0 + 3).map((l) => l.id)).toEqual([b.id]);
  });
});

describe('the page', () => {
  async function render(token: string): Promise<string> {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime((T0 + 60) * 1000);
    return renderToString(await page.default({ params: Promise.resolve({ token }) })).replace(/<!-- -->/g, '');
  }

  it('a good token renders the draft, with the banner', async () => {
    const { token } = links.createPreviewLink(db, postId, T0)!;
    const html = await render(token);
    expect(html).toContain('<h1>A draft</h1>');
    expect(html).toContain('Draft words nobody has read.');
    expect(html).toContain('Preview — not published');
  });

  it('⛔ a bad token is notFound(), and nothing of the post', async () => {
    const { token } = links.createPreviewLink(db, postId, T0)!;
    await expect(render(flip(token))).rejects.toMatchObject({ digest: expect.stringContaining('404') });
  });

  it('⛔ noindex, and no referrer', () => {
    expect(page.metadata.robots).toEqual({ index: false, follow: false });
    expect(page.metadata.referrer).toBe('no-referrer');
  });

  /**
   * ⛔ What the page must NOT carry. jsdom cannot see a beacon that renders null, so this
   * reads the page's imports — the instruction; the browser run in the PR is the result:
   * no request to /api/v or /api/like from a preview.
   */
  it('⛔ no view beacon, like button, share links or JSON-LD', () => {
    const source = readFileSync(resolve(__dirname, '../src/app/(public)/preview/[token]/page.tsx'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    for (const forbidden of ['ViewBeacon', 'LikeButton', 'ShareLinks', 'jsonLd', 'ld+json']) {
      expect(source, forbidden).not.toContain(forbidden);
    }
    expect(source).toContain('YouTubeFacade'); // the control: the scan reads real imports
  });
});
