import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { savePost } from '../src/db/queries/publish';
import {
  MAX_PUBLIC_SEARCH_LENGTH,
  boundSearchQuery,
  searchPublishedPosts,
} from '../src/db/queries/posts';
import { renderPost } from '../src/render/publish';
import type { Db } from '../src/db/client';
import type { PostStatus } from '../src/db/queries/publish';

/**
 * ⭐ Issue #216. The FTS5 machinery has existed since #3 and both tokenizers since #9,
 * reachable only from /admin. #81 and #82 built the ADMIN's navigation and search; a
 * reader has had neither the whole time. The expensive half was already built, tested
 * and shipping on the droplet — a mechanism with no way in, and the second one found
 * in a day (#212 was the first).
 *
 * ⛔ THE FIRST TEST BELOW IS THE ONE THAT MATTERS. This is the first unauthenticated
 * path into the search index, and the security model of the public side is that every
 * query filters on status = 'published' — so a page that forgot to check still cannot
 * leak a draft. A search that returned drafts would publish the titles of things I
 * have not published, and the body text along with them.
 */

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;

const doc = (title: string, body: string) => ({
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: title }] },
    { type: 'paragraph', content: [{ type: 'text', text: body }] },
  ],
});

async function seed(
  slug: string,
  title: string,
  body: string,
  status: PostStatus,
  now = 1000,
): Promise<void> {
  const document = doc(title, body);
  const rendered = await renderPost(document);
  savePost(db, {
    slug,
    locale: 'en',
    title,
    summary: `A summary mentioning ${slug}`,
    docJson: document,
    status,
    rendered,
    now,
    ...(status === 'scheduled' ? { scheduledFor: 2_000_000_000 } : {}), // #318: a scheduled post needs a time
  });
}

const titlesFor = (query: string) => searchPublishedPosts(db, query).items.map((p) => p.title);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-search-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
});

afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('⛔ a visitor cannot search their way into a draft', () => {
  /**
   * ⛔ BOTH DIRECTIONS IN ONE TEST, deliberately. "The draft is absent" is an
   * empty-result assertion, and an empty result has two causes — the filter worked, or
   * the search found nothing at all. Pairing it with the published post coming back for
   * the SAME word is what tells those apart.
   */
  it('⛔ the word is in both; only the published one comes back', async () => {
    await seed('published-one', 'A published post', 'It mentions zarquon plainly.', 'published');
    await seed('draft-one', 'An unpublished draft', 'It mentions zarquon too.', 'draft');

    const found = titlesFor('zarquon');

    expect(found, 'the search found nothing at all, so the filter proves nothing').toContain(
      'A published post',
    );
    expect(found).not.toContain('An unpublished draft');
    expect(found).toHaveLength(1);
  });

  it.each<PostStatus>(['draft', 'scheduled', 'archived'])(
    '⛔ and a %s post stays out too',
    async (status) => {
      await seed('visible', 'Visible', 'The word quibbler is here.', 'published');
      await seed('hidden', 'Hidden', 'The word quibbler is here as well.', status);

      const found = titlesFor('quibbler');
      expect(found).toEqual(['Visible']);
    },
  );

  /** ⚠️ The SUMMARY is indexed too, so a draft must not leak through that either. */
  it('⛔ not through the summary field', async () => {
    await seed('draft-two', 'A draft', 'Nothing unusual in the body.', 'draft');
    // The summary is `A summary mentioning draft-two`.
    expect(titlesFor('draft-two')).toEqual([]);
  });
});

describe('results are ordered by relevance', () => {
  /**
   * ⛔ The fixture makes the two orders DISAGREE. The strong match is the OLDEST post,
   * so date order and relevance order cannot both produce it first — without that, a
   * function that just returned the newest matches would pass.
   */
  it('⛔ the best match comes first even when it is the oldest', async () => {
    await seed('strong', 'Litestream', 'Litestream, litestream, and litestream.', 'published', 1000);
    await seed('weak', 'Something else', 'It mentions litestream once, in passing.', 'published', 5000);

    expect(titlesFor('litestream')[0]).toBe('Litestream');
  });

  /**
   * ⚠️ And NOT pinned-first. #212's pinned sort is about the home page's front door;
   * a pinned post outranking the thing you actually searched for is wrong.
   */
  it('⛔ a pinned post does not jump the queue', async () => {
    const document = doc('A pinned post', 'It mentions widget once.');
    const rendered = await renderPost(document);
    savePost(db, {
      slug: 'pinned',
      locale: 'en',
      title: 'A pinned post',
      summary: 'Pinned',
      docJson: document,
      status: 'published',
      rendered,
      now: 1000,
      pinned: true,
    });
    await seed('strong', 'Widget', 'Widget widget widget widget.', 'published', 2000);

    // ⭐ The control: both really are in the results, so "not first" means something.
    const found = titlesFor('widget');
    expect(found).toHaveLength(2);
    expect(found[0]).toBe('Widget');
  });
});

describe('the three outcomes are distinguishable', () => {
  it('a word that matches returns posts', async () => {
    await seed('a', 'Alpha', 'Something about sqlite.', 'published');
    const result = searchPublishedPosts(db, 'sqlite');
    expect(result.items).toHaveLength(1);
    expect(result.queryUnusable).toBe(false);
  });

  /**
   * ⛔ "Nothing matched" and "there was nothing to match with" are DIFFERENT, and
   * collapsing them is how a working search looks broken. This is also the assertion
   * which once passed with the entire search filter deleted — so it is paired
   * with the case above, and it checks WHICH kind of emptiness came back.
   */
  it('⛔ a real word that matches nothing is not the same as an unusable query', async () => {
    await seed('a', 'Alpha', 'Something about sqlite.', 'published');

    const noMatch = searchPublishedPosts(db, 'kangaroo');
    expect(noMatch.items).toEqual([]);
    expect(noMatch.queryUnusable, 'a real word was reported as unusable').toBe(false);

    const unusable = searchPublishedPosts(db, '!!! ???');
    expect(unusable.items).toEqual([]);
    expect(unusable.queryUnusable, 'punctuation was reported as a real search').toBe(true);
  });

  it('an empty query asks nothing and is not an error', async () => {
    await seed('a', 'Alpha', 'Something about sqlite.', 'published');
    for (const empty of ['', '   ']) {
      const result = searchPublishedPosts(db, empty);
      expect(result.items).toEqual([]);
      expect(result.queryUnusable).toBe(false);
    }
  });
});

/**
 * ⭐ #9 exists because two-character Chinese queries matched neither index, and the
 * answer was a second FTS5 table with bigram tokenisation. A search test in English
 * only would pass with migration 0002 reverted.
 */
describe('⛔ CJK still works, which is why there are two indexes', () => {
  it('finds a two-character Chinese term', async () => {
    await seed('cjk', 'Notes in Chinese', '这是一篇关于数据库的文章。', 'published');
    expect(titlesFor('数据')).toEqual(['Notes in Chinese']);
  });

  /** ⛔ And a draft in Chinese is just as hidden. The filter is not English-only. */
  it('⛔ but not into a Chinese draft', async () => {
    await seed('cjk-pub', 'Published Chinese', '这是一篇关于数据库的文章。', 'published');
    await seed('cjk-draft', 'Draft Chinese', '这也是关于数据库的草稿。', 'draft');

    const found = titlesFor('数据');
    expect(found).toContain('Published Chinese');
    expect(found).not.toContain('Draft Chinese');
  });

  /** A mixed query has to reach both indexes — §2.5. */
  it('a mixed query reaches both indexes', async () => {
    await seed('mixed', 'Mixed', 'litestream 数据库 together.', 'published');
    expect(titlesFor('litestream')).toEqual(['Mixed']);
    expect(titlesFor('数据')).toEqual(['Mixed']);
  });
});

describe('⛔ the query is capped, because this is the first unauthenticated index path', () => {
  /**
   * ⛔ TESTED WHERE IT ACTS, not through the results — and I got there by being wrong
   * twice.
   *
   * First attempt: a real word followed by padding, expecting the padding to be
   * dropped and the word to match. It returned nothing, because sanitizeFtsQuery ANDs
   * the tokens and the padding token matched nothing. The cap was not what made that
   * empty.
   *
   * Second attempt: the word placed BEYOND the cap so truncation would lose it, paired
   * with the same word inside the cap as a control. The control returned nothing too,
   * for the same AND reason.
   *
   * ⭐ Which is the actual finding: the cap CANNOT change an answer. Any query long
   * enough to be truncated contains a junk token that already matched nothing. It
   * bounds what the tokenizer is handed — a resource bound — so a results-level test of
   * it would have been passing for a reason that had nothing to do with the cap.
   */
  it('⛔ bounds the string that reaches the index', () => {
    const long = 'a'.repeat(MAX_PUBLIC_SEARCH_LENGTH * 3);
    expect(boundSearchQuery(long)).toHaveLength(MAX_PUBLIC_SEARCH_LENGTH);

    // ⭐ Both directions: a short query must come through untouched, or "it is bounded"
    // is true of a function that returns the empty string.
    expect(boundSearchQuery('sqlite')).toBe('sqlite');
    expect(boundSearchQuery('  sqlite  ')).toBe('sqlite');
  });

  it('the cap is a real number and not zero', () => {
    // ⛔ A cap of 0 would truncate every query to nothing and every "no results"
    // assertion in this file would still pass.
    expect(MAX_PUBLIC_SEARCH_LENGTH).toBeGreaterThan(20);
  });

  /** ⚠️ And a long query is still handled rather than throwing. */
  it('a very long query is answered, not an error', async () => {
    await seed('a', 'Alpha', 'Something about sqlite.', 'published');
    const result = searchPublishedPosts(db, 'x'.repeat(MAX_PUBLIC_SEARCH_LENGTH * 5));
    expect(result.items).toEqual([]);
    expect(result.queryUnusable).toBe(false);
  });
});
