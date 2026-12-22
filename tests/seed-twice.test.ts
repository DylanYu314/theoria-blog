import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { RefusedToSeed } from '../src/db/seed-guard';
import { assertEmptyCorpus, corpusSize, resetCorpus, seedPosts } from '../src/db/seed';
import { deletePostPermanently, deletedSlug } from '../src/db/queries/delete-post';
import type { Db } from '../src/db/client';
import type { PostStatus } from '../src/db/queries/publish';

/**
 * ⭐ Issue #91. Seeding twice died with a raw SqliteError and a drizzle stack,
 * and ⚠️ left the database PART-SEEDED - savePost opens a transaction per post,
 * so the run wrote everything up to the collision. Measured before the fix:
 * 1 row in, crash, 20 rows out.
 */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
const NOW = 1_800_000_000;
const URL = './tmp/example.db';

/** ⚠️ Raw SQL: what the database actually holds, not what a query layer reports. */
const deletedSlugsOf = (): string[] =>
  db.all<{ slug: string }>(sql`SELECT slug FROM deleted_slugs`).map((row) => row.slug);

const SMALL: [string, PostStatus][] = [
  ['First seeded post', 'published'],
  ['Second seeded post', 'draft'],
  ['Third seeded post', 'scheduled'],
];

const searchRows = () =>
  db.all<{ n: number }>(sql`SELECT count(*) AS n FROM post_search`)[0]!.n;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-seed2-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
});

afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('seeding on top of an existing corpus', () => {
  it('⛔ CONTROL — an EMPTY database still seeds', async () => {
    // First, because a guard that always refuses looks exactly like a fixed
    // one, and every assertion below would pass against a seeder that no longer
    // works at all.
    expect(() => assertEmptyCorpus(db, URL)).not.toThrow();
    await seedPosts(db, SMALL, NOW);
    expect(corpusSize(db)).toBe(SMALL.length);
  });

  it('⛔ THE RULE — refuses, and not with a SqliteError', async () => {
    await seedPosts(db, SMALL, NOW);

    try {
      assertEmptyCorpus(db, URL);
      throw new Error('expected it to refuse');
    } catch (error) {
      expect(error).toBeInstanceOf(RefusedToSeed);
      const message = (error as Error).message;
      // It has to say the three things I need: how many, which file, and the
      // way out. A refusal that does not is the original complaint again.
      expect(message).toContain(String(SMALL.length));
      expect(message).toContain(URL);
      expect(message).toContain('--reset');
    }
  });

  it('⚠️ the refusal leaves the corpus exactly as it was', async () => {
    await seedPosts(db, SMALL, NOW);
    const before = corpusSize(db);
    expect(() => assertEmptyCorpus(db, URL)).toThrow(RefusedToSeed);
    expect(corpusSize(db)).toBe(before);
  });
});

describe('resetCorpus', () => {
  it('empties the corpus and reports what it removed', async () => {
    await seedPosts(db, SMALL, NOW);
    expect(resetCorpus(db)).toBe(SMALL.length);
    expect(corpusSize(db)).toBe(0);
    // And seeding is possible again, which is the point of it.
    expect(() => assertEmptyCorpus(db, URL)).not.toThrow();
  });

  it('⭐ clears the FTS index too, which no foreign key reaches', async () => {
    await seedPosts(db, SMALL, NOW);
    const afterFirst = searchRows();
    // The control: there ARE index rows, or "the index is empty" is vacuous.
    expect(afterFirst).toBeGreaterThan(0);

    resetCorpus(db);
    expect(searchRows()).toBe(0);

    await seedPosts(db, SMALL, NOW);
    // ⛔ Not doubled. post_search is an FTS5 virtual table written by hand, so
    // deleting only `posts` would orphan its rows - and listAdminPosts joins
    // the ids back to posts and drops the missing ones, so the bloat would
    // never show in the UI.
    expect(searchRows()).toBe(afterFirst);
  });

  /**
   * ⛔ #193. A slug reserved by a permanent delete OUTLIVES the post, on purpose
   * — and it outlived the reset too, so a dev database where I had ever tested
   * #144 could never be seeded again. The seed threw part way through and left
   * the corpus half built.
   *
   * ⚠️ Driven through `seedPosts`, not through the reservations table. "The
   * table is empty" is one step away from the failure; the failure is a seed
   * that throws, and that is what this asserts.
   */
  it('⛔ clears the slug reservations, so a seeded slug can come back', async () => {
    await seedPosts(db, SMALL, NOW);
    const victim = deletedSlugsOf()[0] ?? null;
    expect(victim, 'the control - there is a post to delete').toBeNull();

    // ⭐ Delete one of the seeded posts permanently, the way #144 does it.
    const id = db.all<{ id: string }>(sql`SELECT id FROM posts LIMIT 1`)[0]!.id;
    deletePostPermanently(db, id);
    expect(deletedSlugsOf(), 'the control - the reservation was made').toHaveLength(1);

    resetCorpus(db);
    expect(deletedSlugsOf()).toHaveLength(0);

    // ⛔ THE FAILURE, as an assertion: seeding works again.
    await expect(seedPosts(db, SMALL, NOW)).resolves.toBeTruthy();
    expect(corpusSize(db)).toBe(SMALL.length);
  });

  /**
   * ⛔ THE OTHER DIRECTION. Reset is the only thing allowed to clear a
   * reservation — it exists so a new post cannot take over a URL somebody
   * bookmarked, and a resetCorpus that quietly broke that mechanism would pass
   * the test above perfectly.
   */
  it('⛔ and a reservation still stands when nothing was reset', async () => {
    await seedPosts(db, SMALL, NOW);
    const id = db.all<{ id: string }>(sql`SELECT id FROM posts LIMIT 1`)[0]!.id;
    const slug = db.all<{ slug: string }>(sql`SELECT slug FROM posts WHERE id = ${id}`)[0]!.slug;

    deletePostPermanently(db, id);
    expect(deletedSlug(db, slug)).not.toBeNull();
  });
});
