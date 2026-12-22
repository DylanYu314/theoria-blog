import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../src/db/client';

/**
 * ⛔ #271. A slug another live post holds. Driven through performPublish — the
 * function both the form and the API call — because the bug was never in a part:
 * savePost threw SQLite's own error and nothing on the way out turned it into a
 * sentence, so the API answered an empty 500.
 */

const state = vi.hoisted(() => ({ db: undefined as Db | undefined }));
vi.mock('@/db/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/db/client')>();
  return { ...real, db: () => state.db! };
});

const { createClient, openDatabase } = await import('../src/db/client');
const { applyMigrations } = await import('../src/db/migrate');
const { performPublish, publishSurfaces } = await import('../src/publish/perform');
const { savePost } = await import('../src/db/queries/publish');
const { renderPost } = await import('../src/render/publish');

let dir: string;
let sqlite: BetterSqlite3.Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-slug-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  state.db = createClient(path);
});
afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Words.' }] }] };
const DOC_JSON = JSON.stringify(DOC);

async function publish(slug: string, title: string, id?: string, status: 'published' | 'draft' = 'published') {
  return performPublish({ id, slug, title, docJson: DOC_JSON, status });
}

const titles = () => sqlite.prepare('SELECT t.title FROM posts p JOIN post_translations t ON t.post_id = p.id ORDER BY t.title').all();

describe('a slug another post already has', () => {
  it('a NEW post on it is refused with a sentence naming the post that has it', async () => {
    await publish('sqlite-notes', 'The first one');
    const result = await publish('sqlite-notes', 'A second one');
    expect(result).toMatchObject({ ok: false, reason: 'slug-taken' });
    expect(!result.ok && result.error).toContain('“The first one”');
    // ⛔ and nothing half-saved: one post, still the first
    expect(titles()).toEqual([{ title: 'The first one' }]);
  });

  it('an EDIT onto another post’s slug is refused, and the post keeps its own', async () => {
    await publish('first', 'First');
    const second = await publish('second', 'Second');
    if (!second.ok) throw new Error(second.error);
    const result = await publish('first', 'Second, renamed', second.id);
    expect(result).toMatchObject({ ok: false, reason: 'slug-taken' });
    expect(sqlite.prepare('SELECT slug FROM posts WHERE id = ?').get(second.id)).toEqual({ slug: 'second' });
  });

  /** ⛔ THE CONTROL — the direction that would lock me out of editing anything. */
  it('a post keeping its OWN slug on an edit saves, as it always did', async () => {
    const first = await publish('mine', 'Mine');
    if (!first.ok) throw new Error(first.error);
    expect(await publish('mine', 'Mine, edited', first.id)).toMatchObject({ ok: true, slug: 'mine' });
  });

  it('and a free slug is still free', async () => {
    await publish('taken', 'Taken');
    expect(await publish('free', 'Free')).toMatchObject({ ok: true });
  });
});

describe('an edit that changes the slug purges the OLD url too', () => {
  const SITE = 'https://blog.yoursite.example';
  let clock = 1_800_000_000;
  const save = async (slug: string, status: 'published' | 'draft', id?: string) =>
    savePost(state.db!, { id, slug, locale: 'en', title: 'T', docJson: DOC, status, rendered: await renderPost(DOC), now: (clock += 60) });

  it('a published post renamed: both urls are purged', async () => {
    const before = await save('old-name', 'published');
    const after = await save('new-name', 'published', before.id);
    expect(after.previousSlug).toBe('old-name');
    const urls = publishSurfaces(after, ['en'], SITE);
    expect(urls).toContain(`${SITE}/posts/old-name`);
    expect(urls).toContain(`${SITE}/posts/new-name`);
  });

  /** ⛔ A draft's old slug was never public, so there is nothing at the edge to purge. */
  it('a draft renamed, then published: the old slug is not purged', async () => {
    const draft = await save('working-title', 'draft');
    const live = await save('final-title', 'published', draft.id);
    expect(live.previousSlug).toBe('working-title');
    expect(publishSurfaces(live, ['en'], SITE)).not.toContain(`${SITE}/posts/working-title`);
  });

  it('an unchanged slug reports none', async () => {
    const a = await save('same', 'published');
    expect((await save('same', 'published', a.id)).previousSlug).toBeNull();
  });
});
