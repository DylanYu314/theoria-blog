import { describe, expect, it } from 'vitest';
import { isEmptyQuery, matchExpressions, sanitizeFtsQuery } from '../src/search/query';

/**
 * ⛔ §2.5: never interpolate user input into a MATCH string. FTS5 has operators
 * and a stray quote throws rather than returning nothing.
 *
 * ⭐ Tested against a table of hostile inputs WITH A BENIGN QUERY AS THE
 * CONTROL. A sanitiser that returned null for everything would defeat every
 * hostile case in this file and make search permanently empty.
 */

describe('⛔ the control - a benign query still works', () => {
  /**
   * THE MOST IMPORTANT TEST HERE. Everything below asserts that something
   * dangerous does not survive; all of it passes on `return null`.
   */
  it('a plain word becomes a usable expression', () => {
    expect(sanitizeFtsQuery('passkeys')).toBe('"passkeys"*');
  });

  it('several words become several quoted tokens', () => {
    expect(sanitizeFtsQuery('passkeys recovery codes')).toBe(
      '"passkeys" "recovery" "codes"*',
    );
  });

  it('⭐ the last token is a prefix, so typing finds the post', () => {
    // "passk" must find "Passkeys" - that is the acceptance test in #71.
    expect(sanitizeFtsQuery('passk')).toBe('"passk"*');
  });

  it('is not empty for anything a person would actually type', () => {
    for (const q of ['sqlite', 'WAL mode', 'a denylist', 'guard 2', 'ADR-0001']) {
      expect(isEmptyQuery(q), `treated as empty: ${q}`).toBe(false);
    }
  });
});

describe('hostile input', () => {
  /**
   * ⚠️ Asserted on the RESULT, not by checking it "does not throw". The point is
   * that no operator survives into the expression, so each case is checked for
   * the absence of syntax AND for still being a well-formed token list.
   */
  const HOSTILE: [string, string][] = [
    ['a stray double quote', 'pass"keys'],
    ['an unbalanced quote', '"'],
    ['an FTS5 AND', 'passkeys AND recovery'],
    ['an FTS5 OR', 'passkeys OR recovery'],
    ['an FTS5 NOT', 'passkeys NOT recovery'],
    ['a NEAR query', 'NEAR(passkeys recovery, 3)'],
    ['a column filter', 'title:passkeys'],
    ['a prefix operator', 'pass*keys*'],
    ['an initial-token operator', '^passkeys'],
    ['parentheses', '(passkeys OR recovery)'],
    ['a semicolon and SQL', "passkeys'; DROP TABLE posts;--"],
    ['a lone hyphen', '-'],
    ['braces and brackets', '{passkeys} [recovery]'],
    ['a backslash', 'pass\\keys'],
  ];

  for (const [name, input] of HOSTILE) {
    it(`neutralises ${name}`, () => {
      const expr = sanitizeFtsQuery(input);
      if (expr === null) return; // nothing usable was in it; that is fine

      // ⛔ No FTS5 syntax may survive except the quotes and the trailing * that
      // this function itself emits.
      const withoutOurSyntax = expr.replace(/"/g, '').replace(/\*$/, '');
      expect(withoutOurSyntax, `syntax survived in: ${expr}`).toMatch(/^[\p{L}\p{N}_ ]*$/u);

      // And it must still be a balanced list of quoted tokens.
      expect((expr.match(/"/g) ?? []).length % 2, `unbalanced quotes: ${expr}`).toBe(0);
    });
  }

  it('⛔ AND/OR/NOT survive only as ordinary words, never as operators', () => {
    // They are letters, so they are kept - but quoted, which makes them terms.
    expect(sanitizeFtsQuery('passkeys AND recovery')).toBe('"passkeys" "and" "recovery"*');
  });

  it('returns null when nothing usable is left', () => {
    for (const q of ['', '   ', '"', '***', '()', '-- ;', '!!!']) {
      expect(sanitizeFtsQuery(q), `expected null for ${JSON.stringify(q)}`).toBeNull();
    }
  });
});

describe('CJK goes to the other index', () => {
  it('a Chinese query produces a CJK phrase and no Latin expression', () => {
    const { latin, cjk } = matchExpressions('中文测试');
    expect(latin).toBeNull();
    // ⛔ A phrase, never an AND - see src/search/cjk.ts.
    expect(cjk).toBe('"中文 文测 测试"');
  });

  it('⭐ a mixed query reaches BOTH indexes', () => {
    const { latin, cjk } = matchExpressions('中文 notes');
    expect(latin).toBe('"notes"*');
    expect(cjk).toBe('"中文"');
  });

  it('a Latin query asks nothing of the CJK index', () => {
    expect(matchExpressions('passkeys').cjk).toBeNull();
  });

  it('⛔ CJK characters never leak into the Latin expression', () => {
    // \p{L} matches Han too, so without the strip the Latin index would be
    // asked for a token its tokenizer cannot produce.
    const { latin } = matchExpressions('中文测试');
    expect(latin).toBeNull();
  });
});
