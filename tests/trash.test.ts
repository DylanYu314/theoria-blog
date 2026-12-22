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
import { getPublishedPost, listAdminPosts } from '../src/db/queries/posts';
import type { AdminStatusFilter } from '../src/db/queries/posts';
import { renderPost } from '../src/render/publish';
import { TRASH_DAYS, emptyExpiredTrash, restoreFromTrash, trashPost } from '../src/db/queries/trash';
import { createPreviewLink, resolvePreview } from '../src/db/queries/preview-links';
import { RECURRING } from '../src/jobs/catalogue';
import { ensureScheduled, runDue } from '../src/jobs/runner';

/** ⭐ #320. Trash: off the site now, back as a draft on Restore, gone after 30 days. */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-trash-'));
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
const DAY = 86_400;
const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Words.' }] }] };
async function post(slug: string, status: PostStatus = 'published', extra: { scheduledFor?: number; id?: string } = {}) {
  return savePost(db, { slug, locale: 'en', title: slug, docJson: DOC, status, rendered: await renderPost(DOC), now: T0, tags: [{ slug: 'maths', name: 'Maths' }], ...extra });
}
const row = (slug: string) =>
  sqlite.prepare('SELECT status, trashed_at AS trashedAt, scheduled_for AS scheduledFor FROM posts WHERE slug = ?').get(slug) as
    | { status: string; trashedAt: number | null; scheduledFor: number | null }
    | undefined;
const listed = (status: AdminStatusFilter) =>
  listAdminPosts(db, { status }).items.map((p) => p.slug);

describe('trashing', () => {
  it('takes a published post off the site at once, and says it was published (so it is purged)', async () => {
    const { id } = await post('live');
    expect(getPublishedPost(db, 'live')).not.toBeNull(); // the control
    const trashed = trashPost(db, id, T0 + 10)!;
    expect(trashed).toMatchObject({ slug: 'live', wasPublished: true, tagSlugs: ['maths'] });
    expect(row('live')).toEqual({ status: 'draft', trashedAt: T0 + 10, scheduledFor: null });
    expect(getPublishedPost(db, 'live')).toBeNull();
  });

  it('⛔ a scheduled post loses its schedule — the job must never publish rubbish', async () => {
    const { id } = await post('soon', 'scheduled', { scheduledFor: T0 + 600 });
    trashPost(db, id, T0 + 10);
    expect(row('soon')).toMatchObject({ status: 'draft', scheduledFor: null });
  });

  it('trashing twice does nothing the second time', async () => {
    const { id } = await post('x');
    trashPost(db, id, T0);
    expect(trashPost(db, id, T0 + 5)).toBeNull();
    expect(row('x')!.trashedAt).toBe(T0);
  });
});

describe('the admin list', () => {
  it('⛔ a trashed post is ONLY under Trash, and counted only there', async () => {
    const { id } = await post('binned', 'draft');
    await post('kept', 'draft');
    trashPost(db, id, T0);
    expect(listed('all')).toEqual(['kept']);
    expect(listed('draft')).toEqual(['kept']);
    expect(listed('trash')).toEqual(['binned']);
    const { counts } = listAdminPosts(db);
    expect([counts.all, counts.draft, counts.trash]).toEqual([1, 1, 1]);
  });
});

describe('restoring', () => {
  it('⛔ comes back as a DRAFT — never straight to published', async () => {
    const { id } = await post('was-live');
    trashPost(db, id, T0);
    expect(restoreFromTrash(db, id, T0 + 5)).toBe(true);
    expect(row('was-live')).toMatchObject({ status: 'draft', trashedAt: null });
    expect(getPublishedPost(db, 'was-live')).toBeNull();
    expect(listed('draft')).toEqual(['was-live']);
  });

  it('a post not in Trash cannot be "restored"', async () => {
    const { id } = await post('fine');
    expect(restoreFromTrash(db, id, T0)).toBe(false);
  });

  it('saving a trashed post takes it out of Trash — it can never be published AND binned', async () => {
    const { id } = await post('edited');
    trashPost(db, id, T0);
    await post('edited', 'published', { id });
    expect(row('edited')).toMatchObject({ status: 'published', trashedAt: null });
  });
});

describe('⛔ gone for good after 30 days', () => {
  it('29 days 23 hours: kept. 30 days: deleted, with its revisions', async () => {
    const { id } = await post('old');
    trashPost(db, id, T0);
    expect(emptyExpiredTrash(db, T0 + TRASH_DAYS * DAY - 3600)).toEqual([]);
    expect(emptyExpiredTrash(db, T0 + TRASH_DAYS * DAY).map((d) => d.slug)).toEqual(['old']);
    expect(row('old')).toBeUndefined();
    expect(sqlite.prepare('SELECT count(*) AS c FROM post_revisions').get()).toEqual({ c: 0 });
  });

  it('the control: an ARCHIVED post, however old, is not touched', async () => {
    await post('archived-long-ago', 'archived');
    expect(emptyExpiredTrash(db, T0 + 1000 * DAY)).toEqual([]);
    expect(row('archived-long-ago')!.status).toBe('archived');
  });

  it('⭐ the hourly job does it', async () => {
    const { id } = await post('old');
    trashPost(db, id, T0);
    ensureScheduled(db, RECURRING, T0 + TRASH_DAYS * DAY);
    await runDue(db, RECURRING, T0 + TRASH_DAYS * DAY + 3600);
    expect(row('old')).toBeUndefined();
  });
});

describe('a preview link', () => {
  it('⛔ stops working while the post is in Trash, and works again after Restore', async () => {
    const { id } = await post('previewed', 'draft');
    const { token } = createPreviewLink(db, id, T0)!;
    trashPost(db, id, T0 + 1);
    expect(resolvePreview(db, token, T0 + 2)).toBeNull();
    restoreFromTrash(db, id, T0 + 3);
    expect(resolvePreview(db, token, T0 + 4)).not.toBeNull();
  });
});
