import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { cjkBigrams, cjkMatchExpression, containsCjk } from '../src/search/cjk';

/**
 * Two indexes, because no single FTS5 tokenizer covers both languages:
 *
 *   post_search      unicode61, for English and anything space-delimited
 *   post_search_cjk  app-built BIGRAMS + unicode61, for Chinese (issue #9)
 *
 * ⛔ Both are asserted in the same run. Testing one alone proves one tokenizer,
 * and the failure this file exists to prevent is silent - a query that returns
 * zero rows with no error looks exactly like a query with no matches.
 */

let dir: string;
let db: BetterSqlite3.Database;

const EN = 'Hello world, an English test article about databases';
const ZH = '你好世界，这是一篇中文测试文章，讲的是北京的搜索引擎';

/**
 * ⛔ THE DECOY, and it took two attempts to build one that works.
 *
 * It must contain EVERY bigram of the query 中文测试 - 中文, 文测, 测试 - with none
 * of them consecutive:
 *
 *     测试内容  -> 测试 试内 内容
 *     中文说明  -> 中文 文说 说明
 *     上文测量  -> 上文 文测 测量
 *
 * A phrase query must reject it; an AND query must accept it. My first decoy
 * merely had 中文 and 测试 far apart, and I only found out it was decorative by
 * replacing the phrase with an AND and watching this test stay green - it was
 * excluded because it lacked 文测, not because of the ordering. A control that
 * passes for the wrong reason has measured nothing.
 */
const DECOY = '测试内容，中文说明，上文测量方法';

/** FTS5 has operators, and a stray quote throws - so terms are always quoted. */
const term = (t: string) => JSON.stringify(t);

function count(table: string, q: string): number {
  const row = db
    .prepare(`SELECT count(*) AS c FROM ${table} WHERE ${table} MATCH ?`)
    .get(q) as { c: number };
  return row.c;
}

/** What the publish transaction will ask for: the CJK query, as FTS5 sees it. */
function cjk(query: string): number {
  const expression = cjkMatchExpression(query);
  if (expression === null) throw new Error(`no CJK in ${query}`);
  return count('post_search_cjk', expression);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-fts-'));
  db = openDatabase(join(dir, 'test.db'));
  applyMigrations(db);

  const en = db.prepare(
    'INSERT INTO post_search (post_id, locale, title, summary, body) VALUES (?, ?, ?, ?, ?)',
  );
  en.run('post-en', 'en', 'English title', 'A summary', EN);
  en.run('post-zh', 'zh', '中文标题', '摘要', ZH);

  // ⭐ The CJK index stores bigrams, not the text. This is the same conversion
  // the publish transaction performs, which is why it is a pure function.
  const zh = db.prepare(
    'INSERT INTO post_search_cjk (post_id, locale, title, summary, body) VALUES (?, ?, ?, ?, ?)',
  );
  zh.run('post-zh', 'zh', cjkBigrams('中文标题'), cjkBigrams('摘要'), cjkBigrams(ZH));
  zh.run('post-decoy', 'zh', cjkBigrams('中文'), '', cjkBigrams(DECOY));
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// The pure function
// ---------------------------------------------------------------------------

describe('cjkBigrams', () => {
  it('emits every adjacent pair inside a run', () => {
    expect(cjkBigrams('中文测试')).toBe('中文 文测 测试');
  });

  it('does not bridge across punctuation, which is not a word boundary I invented', () => {
    // 界 and 这 are adjacent in the string but in different runs. A bigram
    // spanning them would match a query for 界这, which appears in no text.
    expect(cjkBigrams('你好世界，这是')).toBe('你好 好世 世界 这是');
  });

  it('keeps a lone character rather than dropping it', () => {
    // Dropping it would make that character unsearchable, silently.
    expect(cjkBigrams('好')).toBe('好');
    expect(cjkBigrams('a好b')).toBe('好');
  });

  it('ignores text with no CJK at all', () => {
    expect(cjkBigrams(EN)).toBe('');
  });

  it('handles characters outside the BMP without splitting them', () => {
    // ⚠️ 𠮷 is a surrogate pair. Slicing by code unit would emit half of it and
    // produce a token that matches nothing, with no error anywhere.
    expect(cjkBigrams('𠮷野家')).toBe('𠮷野 野家');
  });
});

describe('containsCjk', () => {
  it('is true for Chinese and false for English', () => {
    expect(containsCjk(ZH)).toBe(true);
    expect(containsCjk(EN)).toBe(false);
  });

  it('answers the same way twice', () => {
    // A /g regex shared with test() carries lastIndex between calls and makes
    // every second answer wrong. Cheap to assert, invisible otherwise.
    expect(containsCjk('中文')).toBe(true);
    expect(containsCjk('中文')).toBe(true);
  });
});

describe('cjkMatchExpression', () => {
  it('builds a consecutive-bigram phrase', () => {
    expect(cjkMatchExpression('中文测试')).toBe('"中文 文测 测试"');
  });

  it('is a phrase, not an AND', () => {
    // ⛔ The whole design in one assertion. With AND the decoy matches.
    expect(cjkMatchExpression('中文测试')).not.toContain('AND');
    expect(cjkMatchExpression('中文测试')!.startsWith('"')).toBe(true);
  });

  it('asks for a prefix when the query is one character', () => {
    expect(cjkMatchExpression('中')).toBe('"中"*');
  });

  it('returns null when there is nothing CJK to ask about', () => {
    expect(cjkMatchExpression('English')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// post_search - the English index
// ---------------------------------------------------------------------------

describe('post_search (unicode61) - the English index', () => {
  it('matches an English word', () => {
    expect(count('post_search', term('English'))).toBe(1);
  });

  it('matches case-insensitively', () => {
    expect(count('post_search', term('ENGLISH'))).toBe(1);
  });

  it('does not match a word that is absent', () => {
    // The control. Without it, an index that matched everything would pass the
    // assertions above.
    expect(count('post_search', term('nonexistentword'))).toBe(0);
  });

  it('DOES NOT match Chinese - this is why the second index exists', () => {
    // Not a bug being tolerated: a documented limitation pinned down, so that
    // if a future SQLite changes it, this test tells me rather than the
    // behaviour changing silently underneath the search page.
    expect(count('post_search', term('中文测试'))).toBe(0);
  });

  it('makes each run of Han characters ONE token, which is the actual reason', () => {
    // ⚠️ I first wrote this as "prefix cannot help", and this test proved that
    // too strong. Prefix DOES match when the run begins with the term - the
    // title 中文标题 is one token, so 中文* finds it.
    expect(count('post_search', term('中文') + '*')).toBe(1);

    // ⛔ But only there. 测试 sits mid-run inside 这是一篇中文测试文章, so no prefix
    // reaches it. That is what makes unicode61 unusable for Chinese: it is not
    // that it never matches, it is that it matches only run-initial terms - so
    // it looks like it works right up until the word is not at the start.
    expect(count('post_search', term('测试') + '*')).toBe(0);
    expect(count('post_search', term('北京') + '*')).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// post_search_cjk - the Chinese index (issue #9)
// ---------------------------------------------------------------------------

describe('post_search_cjk (bigrams) - the Chinese index', () => {
  // ⭐ Issue #9, and the reason the whole index was rebuilt. Most Chinese words
  // are exactly two characters, and under the old trigram tokenizer this
  // returned 0 from BOTH indexes with no error.
  it('matches a TWO-character term', () => {
    expect(cjk('中文')).toBe(2); // the post and the decoy both contain it
    expect(cjk('北京')).toBe(1);
    expect(cjk('测试')).toBe(2);
  });

  it('matches three and four-character terms', () => {
    expect(cjk('中文测')).toBe(1);
    expect(cjk('一篇中文')).toBe(1);
    expect(cjk('北京的搜索引擎')).toBe(1);
  });

  it('matches a single character by prefix', () => {
    expect(cjk('北')).toBe(1);
  });

  // ⛔ THE CONTROL. Without these the index could match everything and every
  // assertion above would still pass.
  it('does not match Chinese that is absent', () => {
    expect(cjk('日本語版本')).toBe(0);
    expect(cjk('日本')).toBe(0);
    expect(cjk('龘')).toBe(0);
  });

  // ⛔ THE DECOY. The assertion that proves "phrase" and not "AND".
  it('does not match a post holding every bigram of the query out of order', () => {
    // post-decoy contains 中文, 文测 and 测试 - all three bigrams of 中文测试 - in
    // three separate places. Swap the phrase for an AND and this line goes to 2.
    expect(cjk('中文')).toBe(2);
    expect(cjk('测试')).toBe(2);
    expect(cjk('中文测试')).toBe(1); // only the real post, where they are adjacent
    expect(cjk('中文文章')).toBe(0); // 文文 exists nowhere at all
  });
});

// ---------------------------------------------------------------------------
// Together
// ---------------------------------------------------------------------------

describe('the two indexes together', () => {
  it('covers English and Chinese in the same run', () => {
    // One passing alone proves only one tokenizer, so both are checked here.
    expect(count('post_search', term('English'))).toBe(1);
    expect(cjk('中文')).toBe(2);
  });

  it('routes a query to the right index', () => {
    // The sanitiser in Phase 3 does the splitting; this pins the predicate it
    // will use, so the routing cannot quietly send Chinese to unicode61.
    expect(cjkMatchExpression('English')).toBeNull();
    expect(cjkMatchExpression('中文')).not.toBeNull();
  });
});
