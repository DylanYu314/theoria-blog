import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../src/db/client';

/** ⭐ #317. Revisions: compressed, listed, compared, restored, and thinned. */

const state = vi.hoisted(() => ({ db: undefined as Db | undefined }));
vi.mock('@/db/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/db/client')>();
  return { ...real, db: () => state.db! };
});
vi.mock('@/auth/requireAdmin', () => ({ requireAdmin: async () => undefined, NotAuthorisedError: class extends Error {} }));

const { createClient, openDatabase } = await import('../src/db/client');
const { applyMigrations } = await import('../src/db/migrate');
const { savePost } = await import('../src/db/queries/publish');
const { renderPost } = await import('../src/render/publish');
const rev = await import('../src/db/queries/revisions');
const { RECURRING } = await import('../src/jobs/catalogue');
const { ensureScheduled, runDue } = await import('../src/jobs/runner');
const { default: RevisionsPage } = await import('../src/app/(admin)/admin/(signed-in)/posts/[id]/revisions/page');

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-history-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
  state.db = db;
});
afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const T0 = 1_800_000_000;
const DAY = 86_400;
const doc = (...paras: string[]) => ({ type: 'doc', content: paras.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) });
async function save(paras: string[], over: { id?: string; title?: string; now?: number } = {}) {
  return savePost(db, {
    id: over.id, slug: 'a-post', locale: 'en', title: over.title ?? 'A post', docJson: doc(...paras),
    status: 'draft', rendered: await renderPost(doc(...paras)), now: over.now ?? T0,
  });
}
const rows = () =>
  sqlite.prepare('SELECT id, codec, doc_json AS docJson, created_at AS at FROM post_revisions ORDER BY created_at, rowid').all() as Array<{
    id: string;
    codec: 'none' | 'br';
    docJson: string;
    at: number;
  }>;

describe('⭐ compressed, §2.2', () => {
  it('a new revision is brotli, reads back byte-identical, and is actually smaller', async () => {
    const long = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} of a post that repeats itself, as editor JSON does.`);
    await save(long);
    const [row] = rows();
    expect(row!.codec).toBe('br');
    expect(rev.decodeRevision(row!)).toBe(JSON.stringify(doc(...long)));
    // ⛔ The control: "compressed" must mean SMALLER, base64 overhead included.
    expect(row!.docJson.length).toBeLessThan(JSON.stringify(doc(...long)).length / 4);
  });

  it('a row from before #317 (codec none) still reads, through every reader', async () => {
    const { id } = await save(['current']);
    sqlite
      .prepare("INSERT INTO post_revisions (id, post_id, locale, doc_json, codec, created_at) VALUES ('old1', ?, 'en', ?, 'none', ?)")
      .run(id, JSON.stringify(doc('from the old days')), T0 - DAY);
    expect(rev.getRevision(db, id, 'old1')?.doc).toEqual(doc('from the old days'));
    const listed = rev.listRevisions(db, id, 'en').find((r) => r.id === 'old1');
    expect(listed).toMatchObject({ title: null, words: 4 });
  });
});

describe('the text a diff compares', () => {
  it('one block per line, through lists and headings', () => {
    const d = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'One ' }, { type: 'text', marks: [{ type: 'bold' }], text: 'bold' }, { type: 'text', text: ' word.' }] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'an item' }] }] }] },
      ],
    };
    expect(rev.docText(d)).toBe('Title\nOne bold word.\nan item');
  });
});

describe('listing and finding', () => {
  it('newest first, with what made each', async () => {
    const { id } = await save(['one']);
    await save(['one', 'two'], { id, now: T0 + 10 });
    rev.autosave(db, { postId: id, locale: 'en', title: 'A post', summary: '', docJson: JSON.stringify(doc('three')) }, T0 + 20);
    expect(rev.listRevisions(db, id, 'en').map((r) => [r.kind, r.createdAt, r.words])).toEqual([
      ['autosave', T0 + 20, 1],
      ['save', T0 + 10, 2],
      ['save', T0, 1],
    ]);
  });

  it('⛔ a revision id from ANOTHER post is not found', async () => {
    const a = await save(['a']);
    const b = await savePost(db, { slug: 'b', locale: 'en', title: 'B', docJson: doc('b'), status: 'draft', rendered: await renderPost(doc('b')), now: T0 });
    const bRevision = rev.listRevisions(db, b.id, 'en')[0]!.id;
    expect(rev.getRevision(db, a.id, bRevision)).toBeNull();
    expect(rev.getRevision(db, b.id, bRevision)).not.toBeNull(); // the control
  });
});

describe('⛔ thinning: everything for 90 days, then the last of each day', () => {
  async function history(): Promise<string> {
    const { id } = await save(['v0'], { now: T0 });
    const add = (at: number, text: string) =>
      rev.autosave(db, { postId: id, locale: 'en', title: 'A post', summary: '', docJson: JSON.stringify(doc(text)) }, at);
    // an old day with three revisions, an old day with one, and a recent day with three
    add(T0 + 3600, 'old a'); add(T0 + 7200, 'old b'); add(T0 + 10_800, 'old c');
    add(T0 + 2 * DAY, 'lonely');
    add(T0 + 200 * DAY, 'new a'); add(T0 + 200 * DAY + 60, 'new b'); add(T0 + 200 * DAY + 120, 'new c');
    return id;
  }

  it('old days keep only their newest; recent days keep everything; a lone day keeps its one', async () => {
    const id = await history();
    const removed = rev.thinRevisions(db, T0 + 200 * DAY + 3600);
    const left = rows().map((r) => JSON.parse(rev.decodeRevision(r)).content[0].content[0].text);
    expect(left).toEqual(['old c', 'lonely', 'new a', 'new b', 'new c']);
    expect(removed).toBe(3); // v0, old a, old b
    expect(rev.listRevisions(db, id, 'en')).toHaveLength(5);
  });

  it('the boundary: a day 89 days old is untouched', async () => {
    await history();
    expect(rev.thinRevisions(db, T0 + 89 * DAY)).toBe(0);
  });

  it('⭐ the hourly job runs it', async () => {
    await history();
    ensureScheduled(db, RECURRING, T0 + 200 * DAY);
    await runDue(db, RECURRING, T0 + 200 * DAY + 3600);
    expect(rows()).toHaveLength(5);
  });
});

describe('the history page, rendered', () => {
  const render = async (id: string, compare?: string) =>
    renderToString(await RevisionsPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({ compare }) })).replace(/<!-- -->/g, '');

  it('lists every revision, with a way to compare each', async () => {
    const { id } = await save(['first words']);
    await save(['first and second words'], { id, now: T0 + 60 });
    const html = await render(id);
    expect(html.match(/Compare with now/g)).toHaveLength(2);
    expect(html).toContain('2 revisions');
  });

  it('compare shows what changed since, and offers the editor — never a direct restore', async () => {
    const { id } = await save(['the cat sat']);
    await save(['the dog sat today'], { id, title: 'Retitled', now: T0 + 60 });
    const old = rev.listRevisions(db, id, 'en').at(-1)!.id;
    const html = await render(id, old);
    expect(html).toContain('<del>cat</del><ins>dog</ins><span> sat</span><ins> today</ins>');
    expect(html).toContain('Title: <del>A post</del> <ins>Retitled</ins>');
    expect(html).toContain(`href="/admin/posts/${id}/edit?revision=${old}"`);
    expect(html).not.toMatch(/<form|method="post"/i);
  });

  it('an unknown revision shows no comparison', async () => {
    const { id } = await save(['x']);
    expect(await render(id, '01NOSUCHREVISION')).not.toContain('→ now');
  });
});
