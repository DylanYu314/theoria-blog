import { cjkMatchExpression, containsCjk } from './cjk';

/**
 * Turning what someone typed into an FTS5 MATCH expression.
 *
 * ⛔ NEVER interpolate user input into a MATCH string. FTS5 has operators - AND,
 * OR, NOT, NEAR, `*`, `^`, column filters - and a stray double quote throws
 * rather than returning nothing. §2.5 of the plan.
 *
 * ⭐ The approach is an ALLOWLIST: strip the input down to letters, digits and
 * underscores, then re-emit each surviving run as a quoted token. Nothing a
 * person can type survives as syntax, because the only characters that get
 * through cannot BE syntax. A denylist of dangerous characters is how the next
 * operator nobody thought of gets in.
 */

/** Letters, digits and underscore. `\p{L}` covers CJK too; see splitQuery. */
const WORD_RUN = /[\p{L}\p{N}_]+/gu;

/** Everything that is not CJK, so the Latin index gets only what it can use. */
const CJK_CHARS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;

/**
 * The expression for `post_search`, or null when nothing usable is left.
 *
 * ⚠️ The LAST token gets a `*`. Finding a post while typing its name is the
 * whole job - "passk" has to find "Passkeys" - and the index is built with
 * `prefix='2 3'` for exactly this.
 */
export function sanitizeFtsQuery(raw: string): string | null {
  const latinOnly = raw.replace(CJK_CHARS, ' ');
  const tokens = latinOnly.toLowerCase().match(WORD_RUN) ?? [];
  if (tokens.length === 0) return null;

  return tokens
    .map((token, i) => (i === tokens.length - 1 ? `"${token}"*` : `"${token}"`))
    .join(' ');
}

export interface MatchExpressions {
  /** For `post_search`. Null when the query was only CJK, or only punctuation. */
  latin: string | null;
  /** For `post_search_cjk`. Null when the query contains no CJK. */
  cjk: string | null;
}

/**
 * ⭐ Both indexes, because neither can answer for the other. A mixed query like
 * `中文 notes` has to reach both and be deduped by the caller - §2.5.
 */
export function matchExpressions(raw: string): MatchExpressions {
  return {
    latin: sanitizeFtsQuery(raw),
    cjk: containsCjk(raw) ? cjkMatchExpression(raw) : null,
  };
}

/** True when there is nothing worth asking either index. */
export function isEmptyQuery(raw: string): boolean {
  const { latin, cjk } = matchExpressions(raw);
  return latin === null && cjk === null;
}
