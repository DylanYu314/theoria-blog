import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import type { Db } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { savePost } from '../src/db/queries/publish';
import { renderPost } from '../src/render/publish';
import { autosave, decodeRevision, discardAutosaves, pendingAutosave } from '../src/db/queries/revisions';

/** ⭐ #302 part 2. Autosave writes a revision and nothing else; the banner reads it back. */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-autosave-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
});
afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const T0 = 1_800_000_000;
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
async function save(text: string, over: { id?: string; title?: string; summary?: string; status?: 'draft' | 'published'; now?: number } = {}) {
  return savePost(db, {
    id: over.id,
    slug: 'a-post',
    locale: 'en',
    title: over.title ?? 'A post',
    summary: over.summary ?? 'One line',
    docJson: doc(text),
    status: over.status ?? 'published',
    rendered: await renderPost(doc(text)),
    now: over.now ?? T0,
  });
}
const auto = (id: string, text: string, now: number, title = 'A post') =>
  autosave(db, { postId: id, locale: 'en', title, summary: 'One line', docJson: JSON.stringify(doc(text)) }, now);
const revisions = () =>
  sqlite.prepare('SELECT kind, title, summary, created_at AS at FROM post_revisions ORDER BY created_at, rowid').all() as Array<{
    kind: string;
    title: string | null;
    summary: string | null;
    at: number;
  }>;
/** What a reader, the search box and the edge depend on — none of it may move on an autosave. */
const live = () =>
  JSON.stringify([
    sqlite.prepare('SELECT * FROM posts').all(),
    sqlite.prepare('SELECT * FROM post_translations').all(),
    sqlite.prepare('SELECT rowid, * FROM post_search').all(),
  ]);

describe('⛔ an autosave writes a revision and NOTHING else', () => {
  it('the post, its html and its search entry are byte-identical afterwards', async () => {
    const { id } = await save('published words');
    const before = live();
    expect(auto(id, 'unsaved words', T0 + 60)).toEqual({ ok: true, written: true, at: T0 + 60 });
    expect(live()).toBe(before);
    // ⛔ The control: the autosave DID land — so "nothing moved" is the rule, not a no-op.
    expect(revisions().at(-1)).toMatchObject({ kind: 'autosave', at: T0 + 60 });
    const bodies = (sqlite.prepare('SELECT doc_json AS docJson, codec FROM post_revisions').all() as Array<{ docJson: string; codec: 'none' | 'br' }>).map(decodeRevision);
    expect(bodies.join('\n')).toContain('unsaved words');
  });

  it('content identical to the newest revision writes nothing', async () => {
    const { id } = await save('words');
    const count = revisions().length;
    expect(auto(id, 'words', T0 + 60)).toEqual({ ok: true, written: false, at: T0 });
    expect(revisions()).toHaveLength(count);
    // the control: a one-word change is written
    expect(auto(id, 'words!', T0 + 61).ok && auto(id, 'words!', T0 + 62)).toEqual({ ok: true, written: false, at: T0 + 61 });
  });

  it('a post that does not exist is refused', () => {
    expect(auto('01NOSUCHPOST', 'x', T0)).toEqual({ ok: false, reason: 'no-such-post' });
    expect(revisions()).toEqual([]);
  });
});

describe('a save’s revision says what made it, and keeps the title and summary', () => {
  it('publish, then a draft save', async () => {
    const { id } = await save('one', { status: 'published' });
    await save('two', { id, status: 'draft', title: 'Retitled', now: T0 + 10 });
    expect(revisions()).toEqual([
      { kind: 'publish', title: 'A post', summary: 'One line', at: T0 },
      { kind: 'save', title: 'Retitled', summary: 'One line', at: T0 + 10 },
    ]);
  });

  // ⭐ New: a title-only change is a change. The control is an identical save, which writes none.
  it('a title-only change is a revision; an identical save is not', async () => {
    const { id } = await save('same');
    await save('same', { id, title: 'New title', now: T0 + 5 });
    await save('same', { id, title: 'New title', now: T0 + 9 });
    expect(revisions().map((r) => r.title)).toEqual(['A post', 'New title']);
  });

  it('⛔ the database refuses a kind it does not know', async () => {
    const { id } = await save('x');
    expect(() =>
      sqlite
        .prepare("INSERT INTO post_revisions (id, post_id, locale, doc_json, kind) VALUES ('r1', ?, 'en', '{}', 'whatever')")
        .run(id),
    ).toThrow(/CHECK constraint/);
  });
});

describe('the banner’s source: autosaves made after the last save', () => {
  it('an autosave after the save is pending; one in the same second is not', async () => {
    const { id } = await save('saved');
    expect(pendingAutosave(db, id, 'en', T0)).toBeNull();
    auto(id, 'same second', T0);
    expect(pendingAutosave(db, id, 'en', T0)).toBeNull();
    auto(id, 'later', T0 + 30, 'Later title');
    expect(pendingAutosave(db, id, 'en', T0)).toEqual({ at: T0 + 30, title: 'Later title', summary: 'One line', doc: doc('later') });
  });

  it('a save after it makes it history, not pending', async () => {
    const { id } = await save('saved');
    auto(id, 'autosaved', T0 + 30);
    await save('saved again', { id, now: T0 + 40 });
    expect(pendingAutosave(db, id, 'en', T0 + 40)).toBeNull();
  });

  it('Discard deletes only the autosaves after the save — never a save, never older history', async () => {
    const { id } = await save('one');
    auto(id, 'old autosave', T0 + 5);
    await save('two', { id, now: T0 + 10 });
    auto(id, 'unwanted', T0 + 20);
    auto(id, 'unwanted too', T0 + 25);
    expect(discardAutosaves(db, id, 'en', T0 + 10)).toBe(2);
    expect(revisions().map((r) => [r.kind, r.at])).toEqual([
      ['publish', T0],
      ['autosave', T0 + 5],
      ['publish', T0 + 10],
    ]);
  });

  /**
   * ⛔ The test above could not tell: after its cutoff there were ONLY autosaves, so
   * deleting the `kind` filter changed nothing and it stayed green — found by doing
   * exactly that. Here a SAVE sits after the cutoff (a cutoff read before another device
   * saved), and it must survive.
   */
  it('⛔ even with a cutoff older than a save, the save survives', async () => {
    const { id } = await save('one');
    auto(id, 'autosave', T0 + 5);
    await save('two', { id, now: T0 + 10 });
    auto(id, 'autosave too', T0 + 20);
    expect(discardAutosaves(db, id, 'en', T0)).toBe(2);
    expect(revisions().map((r) => [r.kind, r.at])).toEqual([
      ['publish', T0],
      ['publish', T0 + 10],
    ]);
  });
});
