import { createHighlighter, createCssVariablesTheme } from 'shiki';
import type { Highlighter } from 'shiki';
import { HIGHLIGHT_LANGUAGES } from './languages';

/**
 * Syntax highlighting, run ONCE at publish and stored in the html column.
 *
 * ⭐ This is the whole point of rendering at publish time. Shiki carries a full
 * TextMate grammar engine; running it per request on one vCPU would make every
 * page view pay for work whose answer never changes.
 *
 * ⚠️ CSS-variables theme, not a baked colour theme. A baked theme writes
 * `style="color:#abb2bf"` onto every token, which would put inline styles in
 * public HTML and force `'unsafe-inline'` into the public CSP's style-src -
 * exactly what §2.4 step 6 exists to avoid. With CSS variables the colours live
 * in a stylesheet and the HTML carries only classes.
 */

export const CSS_VARIABLE_THEME = 'theoria';

export { HIGHLIGHT_LANGUAGES, isHighlightLanguage, languageProblem } from './languages';
export type { HighlightLanguage } from './languages';

let highlighterPromise: Promise<Highlighter> | null = null;

/**
 * Created once per process and reused. ⚠️ Cached as the PROMISE, not the
 * resolved value: caching the value means two concurrent publishes both see
 * null and both build a highlighter, and the second one's grammars are loaded
 * for nothing.
 */
export function getHighlighter(): Promise<Highlighter> {
  highlighterPromise ??= createHighlighter({
    themes: [createCssVariablesTheme({ name: CSS_VARIABLE_THEME, variablePrefix: '--shiki-' })],
    langs: [...HIGHLIGHT_LANGUAGES],
  });
  return highlighterPromise;
}

/** Only for tests, so one case cannot leak a highlighter into the next. */
export function resetHighlighter(): void {
  highlighterPromise = null;
}
