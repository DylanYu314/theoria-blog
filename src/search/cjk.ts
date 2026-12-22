/**
 * ⭐ The CJK half of search, issue #9.
 *
 * FTS5 ships no tokenizer that can match a two-character Chinese query, and
 * most Chinese words are exactly two characters - 中文, 测试, 北京, 搜索, 文章.
 *
 * `unicode61` makes each run of Han characters ONE token. ⚠️ It is not that it
 * never matches: a prefix query finds a term the run BEGINS with, so 中文* finds
 * the title 中文标题. It is that nothing reaches a term mid-run - 测试 inside
 * 这是一篇中文测试文章 is unreachable - so it appears to work right up until the
 * word is not at the start. `trigram` cannot match any query shorter than three
 * characters, by MATCH, by prefix, or via LIKE. Both indexes, zero results, no
 * error.
 *
 * So the app does the segmenting: every adjacent pair inside each Han run
 * becomes a token, and a query becomes a PHRASE of consecutive bigrams. FTS5's
 * position lists then do the substring matching for us.
 *
 *     这是一篇中文测试文章  ->  这是 是一 一篇 篇中 中文 文测 测试 试文 文章
 *     query 中文测试       ->  "中文 文测 测试"
 *
 * ⛔ A phrase, never an AND. A post that contains 中文 in one paragraph and 测试
 * in another must not match 中文测试. tests/search-tokenizers.test.ts carries a
 * decoy fixture that does exactly that, because an AND-based version of this
 * function passes every other assertion in the file.
 */

/**
 * Runs of CJK characters. Covers Han plus the Japanese kana, because a reader
 * pasting Japanese into the search box should get "no results", not a crash -
 * and because `\p{Script=Han}` alone silently drops kana mid-word.
 */
const CJK_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;

/** ⚠️ Its own non-global copy. A /g regex carries lastIndex between calls, so
 *  sharing one with test() makes every second call answer differently. */
const CJK_ANY = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

export function containsCjk(text: string): boolean {
  return CJK_ANY.test(text);
}

/**
 * Every adjacent pair inside each CJK run, space-separated. A run of exactly one
 * character is emitted whole - dropping it would make that character
 * unsearchable, and a lone character between punctuation is common.
 */
export function cjkBigrams(text: string): string {
  const out: string[] = [];
  for (const run of text.match(CJK_RUN) ?? []) {
    const chars = [...run];
    if (chars.length === 1) {
      out.push(chars[0]!);
      continue;
    }
    for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i]! + chars[i + 1]!);
  }
  return out.join(' ');
}

/**
 * The FTS5 MATCH expression for a CJK query, or null when there is no CJK in it
 * (in which case `post_search` is the index to ask).
 *
 * ⛔ The result is always a quoted phrase. Never interpolate raw user input into
 * a MATCH string: FTS5 has operators, and a stray quote throws.
 */
export function cjkMatchExpression(query: string): string | null {
  const bigrams = cjkBigrams(query);
  if (bigrams.length === 0) return null;

  // A single CJK character produces one token that is that character, which no
  // bigram equals - so ask for it as a prefix instead. Measured at 0.33 ms
  // without a prefix index, which is why the migration does not build one.
  const isSingleCharacter = [...query.replace(/\s+/g, '')].length === 1;
  if (isSingleCharacter) return `"${bigrams}"*`;

  return `"${bigrams}"`;
}
