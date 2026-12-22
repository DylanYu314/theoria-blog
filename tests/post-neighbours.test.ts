import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { savePost } from '../src/db/queries/publish';
import { getNeighbours } from '../src/db/queries/posts';
import { renderPost } from '../src/render/publish';
import type { Db } from '../src/db/client';
import type { PostStatus } from '../src/db/queries/publish';

/**
 * ⭐ Issue #114, prev/next.
 *
 * ⛔ THE FIXTURE IS THE POINT. An unpublished post sits BETWEEN two published
 * ones. Without that, "prev/next skips drafts" is true of any corpus whose
 * drafts happen to be at the ends - the same empty-result trap in a different
 * costume.
 */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
let oldestId: string;

const docFor = (t: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }],
});

async function add(
  slug: string,
  title: string,
  status: PostStatus,
  publishedAt: number,
  id?: string,
) {
  const rendered = await renderPost(docFor(`Body of ${title}`));
  return savePost(db, {
    id,
    slug,
    locale: 'en',
    title,
    summary: null,
    docJson: docFor(`Body of ${title}`),
    status,
    rendered,
    now: publishedAt,
  });
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-neigh-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);

  // Oldest → newest. ⭐ The draft and the archived one are deliberately in the
  // MIDDLE of the run, not at an end.
  oldestId = (await add('oldest', 'Oldest', 'published', 1_000)).id;
  await add('a-draft', 'A draft', 'draft', 2_000);
  await add('middle', 'Middle', 'published', 3_000);
  await add('an-archived', 'An archived', 'archived', 4_000);
  await add('newest', 'Newest', 'published', 5_000);
});

afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('prev/next', () => {
  it('⛔ THE MIDDLE CASE — a post has both, and they are the published neighbours', () => {
    // ⚠️ Without this, "the link is absent" passes for a page where the
    // component never rendered at all.
    const n = getNeighbours(db, 'middle');
    expect(n.previous?.slug).toBe('oldest');
    expect(n.next?.slug).toBe('newest');
  });

  it('⛔ THE RULE — the draft between them is stepped over, not linked', () => {
    const n = getNeighbours(db, 'middle');
    expect(n.previous?.slug).not.toBe('a-draft');
    expect(n.next?.slug).not.toBe('an-archived');
    // And nothing anywhere links to either.
    for (const slug of ['oldest', 'middle', 'newest']) {
      const x = getNeighbours(db, slug);
      expect([x.previous?.slug, x.next?.slug]).not.toContain('a-draft');
      expect([x.previous?.slug, x.next?.slug]).not.toContain('an-archived');
    }
  });

  it('⚠️ the newest has no next', () => {
    const n = getNeighbours(db, 'newest');
    expect(n.next).toBeNull();
    // The control: it still HAS a previous, so this is not just an empty result.
    expect(n.previous?.slug).toBe('middle');
  });

  it('⚠️ the oldest has no previous', () => {
    const n = getNeighbours(db, 'oldest');
    expect(n.previous).toBeNull();
    expect(n.next?.slug).toBe('middle');
  });

  it('a slug that is not published has no neighbours at all', () => {
    // A draft's own page is a 404, so this should never be reached - but
    // returning someone else's neighbours would be worse than returning none.
    expect(getNeighbours(db, 'a-draft')).toEqual({ previous: null, next: null });
    expect(getNeighbours(db, 'does-not-exist')).toEqual({ previous: null, next: null });
  });

  it('⛔ EDITING an old post does not move it in the reading order', async () => {
    /**
     * ⚠️ This test exists because breaking the ordering to `updated_at` did NOT
     * fail without it. The original fixture set published_at and updated_at to
     * the same value on every post, so both orderings agreed and the rule was
     * untested.
     *
     * Re-saving 'oldest' is an EDIT: savePost keeps published_at at 1_000 and
     * moves updated_at to 9_000. Ordered by updated_at it would jump to the
     * front; ordered by published_at it must not move at all.
     */
    await add('oldest', 'Oldest, with a typo fixed', 'published', 9_000, oldestId);

    const n = getNeighbours(db, 'middle');
    expect(n.previous?.slug).toBe('oldest');
    expect(n.next?.slug).toBe('newest');

    // And it is still the oldest: nothing before it.
    expect(getNeighbours(db, 'oldest').previous).toBeNull();
    // The control: the edit really did happen, so this is not a no-op test.
    expect(getNeighbours(db, 'middle').previous?.title).toBe('Oldest, with a typo fixed');
  });

  it('⭐ carries the title, so the link can say where it goes', () => {
    // "Next →" with no title is a link a reader has to gamble on.
    expect(getNeighbours(db, 'middle').next?.title).toBe('Newest');
    expect(getNeighbours(db, 'middle').previous?.title).toBe('Oldest');
  });
});
