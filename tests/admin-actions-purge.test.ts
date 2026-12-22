import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../src/db/client';

/**
 * ⭐ #218. The admin ACTIONS, driven for real against a migrated database, and
 * what each one tells the edge to forget.
 *
 * ⛔ Archive, restore and permanent delete had no test of their purge at all —
 * for tags, categories or anything — only surfacesFor() had, which is the part,
 * not the pipeline. The only things stubbed are the edges this file cannot run:
 * the request headers, the session, and the purge call itself, which is what the
 * assertions read.
 */

const state = vi.hoisted(() => ({
  db: undefined as Db | undefined,
  purged: [] as string[][],
  admin: true,
}));

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('@/auth/requireAdmin', () => ({
  NotAuthorisedError: class extends Error {},
  requireAdmin: async () => {
    if (!state.admin) throw new Error('not signed in');
  },
}));
vi.mock('@/lib/cloudflare', () => ({
  purgeCloudflare: async (urls: string[]) => {
    state.purged.push(urls);
    return { attempted: urls.length, purged: urls.length, failures: [] };
  },
}));
vi.mock('@/db/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/db/client')>();
  return { ...real, db: () => state.db! };
});

const { createClient, openDatabase } = await import('../src/db/client');
const { applyMigrations } = await import('../src/db/migrate');
const { savePost } = await import('../src/db/queries/publish');
const { parseTags, parseCategory } = await import('../src/lib/taxonomy-slug');
const { renderPost } = await import('../src/render/publish');
const { createFolder, getFolderForEdit } = await import('../src/db/queries/folders');
const postActions = await import('../src/app/(admin)/admin/(signed-in)/posts/actions');
const { bulkEditAction } = await import('../src/app/(admin)/admin/(signed-in)/posts/bulk-actions');
const folderActions = await import('../src/app/(admin)/admin/(signed-in)/folders/actions');

const SITE = 'https://blog.yoursite.example';
let dir: string;
let sqlite: BetterSqlite3.Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-actions-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  state.db = createClient(path);
  state.purged = [];
  state.admin = true;
});

afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Words.' }] }] };
let clock = 1_800_000_000;

async function post(slug: string, status: 'published' | 'draft' = 'published') {
  const tags = parseTags(['Maths']);
  const category = parseCategory('Life');
  if ('error' in tags || 'error' in category) throw new Error('fixture');
  return savePost(state.db!, {
    slug,
    locale: 'en',
    title: `Title of ${slug}`,
    docJson: DOC,
    status,
    tags: tags.tags,
    category: category.category,
    rendered: await renderPost(DOC),
    now: (clock += 60),
  }).id;
}

function newFolder() {
  const made = createFolder(state.db!, { name: 'Start here' });
  if (!made.ok) throw new Error(made.error);
  return made.id;
}

const everything = () => state.purged.flat();

describe('the stubs bite', () => {
  /** ⛔ A purge stub nothing reaches would pass every "purged nothing" test below. */
  it('the purge stub is what the actions call', async () => {
    const id = await post('a');
    await postActions.setPostStatusAction(id, 'archived');
    expect(state.purged).toHaveLength(1);
  });

  it('and the session stub refuses when told to, so a refusal is observable', async () => {
    const id = await post('a');
    state.admin = false;
    await expect(postActions.setPostStatusAction(id, 'archived')).rejects.toThrow('not signed in');
    expect(state.purged).toEqual([]);
  });
});

describe('archive, restore and delete purge every page that listed the post', () => {
  it('archiving purges its tag, its category and its folder', async () => {
    const id = await post('a');
    const folder = newFolder();
    await folderActions.saveFolderAction({ id: folder, name: 'Start here', description: '', postIds: [id] });
    state.purged = [];

    await postActions.setPostStatusAction(id, 'archived');
    expect(everything()).toEqual(
      expect.arrayContaining([
        `${SITE}/posts/a`,
        `${SITE}/tags/maths`,
        `${SITE}/categories/life`,
        `${SITE}/folders/start-here`,
        `${SITE}/folders`,
      ]),
    );
  });

  it('restoring purges them too — the post comes BACK onto those pages', async () => {
    const id = await post('a');
    const folder = newFolder();
    await folderActions.saveFolderAction({ id: folder, name: 'Start here', description: '', postIds: [id] });
    await postActions.setPostStatusAction(id, 'archived');
    state.purged = [];

    await postActions.setPostStatusAction(id, 'published');
    expect(everything()).toContain(`${SITE}/folders/start-here`);
  });

  /** ⛔ The control: a post that was never public changes nothing a reader can see. */
  it('archiving a draft purges nothing', async () => {
    const id = await post('a', 'draft');
    await postActions.setPostStatusAction(id, 'archived');
    expect(state.purged).toEqual([]);
  });

  it('a permanent delete purges its folder, read before the cascade took the row', async () => {
    const id = await post('a');
    const folder = newFolder();
    await folderActions.saveFolderAction({ id: folder, name: 'Start here', description: '', postIds: [id] });
    state.purged = [];

    await postActions.deletePostAction(id);
    expect(everything()).toEqual(expect.arrayContaining([`${SITE}/folders/start-here`, `${SITE}/tags/maths`]));
  });
});

describe('the folder actions', () => {
  it('a save writes the order and purges what it changed', async () => {
    const [a, b] = [await post('a'), await post('b')];
    const folder = newFolder();
    const result = await folderActions.saveFolderAction({ id: folder, name: 'Start here', description: '', postIds: [b, a] });
    expect(result).toEqual({ ok: true, purgeFailures: [] });
    expect(getFolderForEdit(state.db!, folder)?.posts.map((p) => p.slug)).toEqual(['b', 'a']);
    expect(everything()).toEqual(expect.arrayContaining([`${SITE}/folders/start-here`, `${SITE}/posts/a`, `${SITE}/posts/b`]));
  });

  /** ⛔ Both directions: signed out, NOTHING is written — not only nothing purged. */
  it('signed out, a save writes nothing', async () => {
    const a = await post('a');
    const folder = newFolder();
    state.admin = false;
    await expect(
      folderActions.saveFolderAction({ id: folder, name: 'Start here', description: '', postIds: [a] }),
    ).rejects.toThrow();
    expect(getFolderForEdit(state.db!, folder)?.posts).toEqual([]);
  });

  it('signed out, a delete deletes nothing, and nor does a create create', async () => {
    const folder = newFolder();
    state.admin = false;
    await expect(folderActions.deleteFolderAction(folder)).rejects.toThrow();
    await expect(folderActions.createFolderAction('Another')).rejects.toThrow();
    expect((sqlite.prepare('SELECT count(*) AS c FROM folders').get() as { c: number }).c).toBe(1);
  });

  it('a delete purges the folder page and every published post that listed it', async () => {
    const [a, b] = [await post('a'), await post('b', 'draft')];
    const folder = newFolder();
    await folderActions.saveFolderAction({ id: folder, name: 'Start here', description: '', postIds: [a, b] });
    state.purged = [];

    expect(await folderActions.deleteFolderAction(folder)).toEqual({ ok: true });
    expect(everything()).toEqual([
      `${SITE}/archive`,
      `${SITE}/folders`,
      `${SITE}/folders/start-here`,
      `${SITE}/posts/a`,
    ]);
  });
});

/** ⛔ #347. Every one of these, with a Chinese version readers can see. */
describe('a post with a live Chinese version', () => {
  const chinese = (id: string) =>
    sqlite.prepare("INSERT INTO post_translations (id, post_id, locale, title, doc_json, html, plain_text, translation_status) VALUES (?, ?, 'zh', '标题', '{}', '', '', 'reviewed')").run(`zh-${id}`, id);
  const purged = () => state.purged.flat();
  const publish = (id: string, slug: string) =>
    postActions.publishAction({ id, slug, title: 'T', docJson: JSON.stringify(DOC), status: 'published' });

  it.each<[string, (id: string) => Promise<unknown>]>([
    ['publish', (id) => publish(id, 'both')],
    ['unpublish', (id) => postActions.setPostStatusAction(id, 'draft')],
    ['trash', (id) => postActions.trashPostAction(id)],
    ['delete for good', (id) => postActions.deletePostAction(id)],
    ['bulk edit', (id) => bulkEditAction({ ids: [id], operation: 'add-tags', value: 'Rust' })],
  ])('%s purges the Chinese page too', async (_name, act) => {
    const id = await post('both');
    chinese(id);
    await act(id);
    expect(purged()).toEqual(expect.arrayContaining([`${SITE}/posts/both`, `${SITE}/zh/posts/both`, `${SITE}/zh`]));
  });

  it('and one without purges no Chinese page', async () => {
    const id = await post('english-only');
    await postActions.setPostStatusAction(id, 'draft');
    expect(purged()).toContain(`${SITE}/posts/english-only`);
    expect(purged().filter((url) => url.includes('/zh'))).toEqual([]);
  });

  it('a folder saved and deleted purges both languages', async () => {
    const id = await post('both');
    chinese(id);
    const made = createFolder(state.db!, { name: 'Queue' });
    if (!made.ok) throw new Error(made.error);
    await folderActions.saveFolderAction({ id: made.id, name: 'Queue', description: '', postIds: [id] });
    const pages = [`${SITE}/folders/queue`, `${SITE}/zh/folders/queue`, `${SITE}/zh/posts/both`];
    expect(purged()).toEqual(expect.arrayContaining(pages));
    state.purged = [];
    await folderActions.deleteFolderAction(made.id);
    expect(purged()).toEqual(expect.arrayContaining(pages));
  });
});
