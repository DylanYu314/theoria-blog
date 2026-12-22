import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../src/db/client';

/** ⭐ #303, from my test report: a folder's name alone can be ambiguous. Read off the rendered page. */

const state = vi.hoisted(() => ({ db: undefined as Db | undefined }));
vi.mock('@/db/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/db/client')>();
  return { ...real, db: () => state.db! };
});

const { createClient, openDatabase } = await import('../src/db/client');
const { applyMigrations } = await import('../src/db/migrate');
const { savePost } = await import('../src/db/queries/publish');
const { createFolder, saveFolder } = await import('../src/db/queries/folders');
const { renderPost } = await import('../src/render/publish');
const { default: FoldersPage } = await import('../src/app/(public)/folders/page');

let dir: string;
let sqlite: BetterSqlite3.Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-folders-page-'));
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
async function folderWith(name: string, description: string) {
  const db = state.db!;
  const { id: postId } = savePost(db, { slug: `in-${name.toLowerCase().replace(/\W+/g, '-')}`, locale: 'en', title: name, docJson: DOC, status: 'published', rendered: await renderPost(DOC) });
  const made = createFolder(db, { name });
  if (!made.ok) throw new Error(made.error);
  const saved = saveFolder(db, { id: made.id, name, description, postIds: [postId] });
  if (!saved.ok) throw new Error(saved.error);
}

describe('/folders shows each folder’s description', () => {
  it('when it has one — and no empty paragraph when it has not', async () => {
    await folderWith('Start here', 'The five posts to read first, in order.');
    await folderWith('Maths', '');
    const html = renderToString(FoldersPage()).replace(/<!-- -->/g, '');
    expect(html).toContain('<p class="summary">The five posts to read first, in order.</p>');
    // ⛔ The control: exactly ONE summary, so the folder without a description got none.
    expect(html.match(/class="summary"/g)).toHaveLength(1);
    expect(html).toContain('>Maths</a>');
  });
});
