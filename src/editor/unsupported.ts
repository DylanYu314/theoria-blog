/**
 * ⭐ Syntax the editor does not implement, spotted while typing.
 *
 * ⛔ The failure this exists for: I typed `$x^2 = y$` expecting maths and
 * got the literal text back. Nothing said whether that was unsupported syntax,
 * a typo, or something that would appear at publish - so the editor was
 * silently lossy, accepting input it would never render.
 *
 * ⚠️ These are HINTS, never rejections. The text is perfectly valid prose and
 * publishing it must keep working; the editor simply says what it will and will
 * not do with it. Refusing to publish over a dollar sign would be a much worse
 * bug than the one being fixed.
 */

export interface UnsupportedHint {
  /** What the author appears to be reaching for. */
  feature: string;
  /** The phase that brings it, so "not yet" is distinguishable from "never". */
  when: string;
  /** The text that triggered it, trimmed for display. */
  sample: string;
}

interface Pattern {
  feature: string;
  when: string;
  match: RegExp;
}

/**
 * ⚠️ Each pattern is deliberately narrow. A false positive here is worse than a
 * miss: a hint that fires on ordinary prose trains me to ignore the hints, and
 * then the real one goes unread too.
 */
const PATTERNS: Pattern[] = [
  {
    feature: 'maths',
    /**
     * ⭐ #123 changed this from "coming in Phase 2" to how to actually do it.
     *
     * ⚠️ Maths now EXISTS, but the input rule is `$$…$$` - double dollars -
     * and single `$x$` still produces literal text. That is exactly the input
     * that started #69, so the hint would have gone from useful to actively
     * misleading: "maths is coming in Phase 2" about a feature that shipped.
     */
    when: 'type $$…$$ for maths, or use the toolbar',
    /**
     * $x$, $x^2$ or $$…$$.
     *
     * ⚠️ The inner text must START with a non-space and, if longer than one
     * character, END with one. That is what keeps "it cost $5 and then $10" out
     * — the run between those dollars begins with a space.
     *
     * ⛔ My first version required TWO inner characters and missed `$x$`, which
     * is the most ordinary formula there is. Found by writing the test first and
     * watching it fail on the simplest possible input.
     */
    match: /\$\$?[^\s$](?:[^$]*[^\s$])?\$\$?/,
  },
  {
    feature: 'tables',
    when: 'Phase 2',
    // A markdown table needs a separator row; a single pipe does not count.
    match: /^\s*\|.*\|\s*$[\r\n]+\s*\|[\s:|-]+\|\s*$/m,
  },
  {
    feature: 'images',
    when: 'Phase 2',
    match: /!\[[^\]]*\]\([^)]+\)/,
  },
  {
    feature: 'highlighting',
    when: 'Phase 2',
    match: /==[^\s=][^=]*[^\s=]==/,
  },
  {
    feature: 'footnotes',
    when: 'not planned',
    match: /\[\^[^\]]+\]/,
  },
];

export function findUnsupported(text: string): UnsupportedHint[] {
  const hints: UnsupportedHint[] = [];

  for (const pattern of PATTERNS) {
    const found = pattern.match.exec(text);
    if (!found) continue;
    hints.push({
      feature: pattern.feature,
      when: pattern.when,
      sample: found[0].replace(/\s+/g, ' ').slice(0, 40),
    });
  }

  return hints;
}

/** Every feature this can hint about, for the reference panel. */
export const HINTABLE_FEATURES = PATTERNS.map((p) => ({ feature: p.feature, when: p.when }));
