// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { POST_STYLESHEET_FILE } from '../src/render/stylesheet';

/**
 * ⭐ #233. Does setting the attribute actually CHANGE anything?
 *
 * ⛔ `post-css-themes.test.ts` reads the stylesheet as text. That catches drift between
 * the two dark blocks and drift from the generator, and it cannot catch a selector that
 * matches nothing — a typo in `[data-theme="dark"]` leaves a perfectly well-formed block
 * that never applies, and every text assertion still passes. *Assert on the result, not
 * the instruction.*
 *
 * ⚠️ WHAT JSDOM CAN AND CANNOT DO HERE, measured rather than assumed:
 *   - it does NOT substitute var() into another property. `getComputedStyle(el).color`
 *     on `.tc-red` comes back as the literal string "var(--tc-red)".
 *   - it DOES apply `:root[data-theme="dark"]` and resolve the custom property itself,
 *     so `getPropertyValue('--tc-red')` on the root moves when the attribute does.
 *
 * So the assertion is on the TOKEN's resolved value, which is the half that can silently
 * stop applying. It cannot see the @media block at all — jsdom has no colour scheme — and
 * that half is the text test's plus my own eyes.
 */

const CSS = readFileSync(POST_STYLESHEET_FILE, 'utf8');

function stylesheetIn(): void {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
}

const tokenOnRoot = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

afterEach(() => {
  document.head.innerHTML = '';
  document.documentElement.removeAttribute('data-theme');
});

describe('⛔ the theme attribute actually applies', () => {
  it('⛔ with no attribute at all, the light values are in force', () => {
    stylesheetIn();
    // ⭐ This is the THIRD state and the one most readers are in: no explicit choice, so
    // nothing is stamped. A palette defined only inside a dark block would come back
    // empty here, which is the bug the amendment names.
    expect(tokenOnRoot('--tc-red')).toBe('#b91c1c');
    expect(tokenOnRoot('--ground')).toBe('#fdfdfc');
    expect(tokenOnRoot('--hl-yellow')).toBe('#fef08a');
  });

  it('⛔ data-theme="dark" moves every token to its dark value', () => {
    stylesheetIn();
    document.documentElement.dataset.theme = 'dark';

    expect(tokenOnRoot('--tc-red')).toBe('#e34848');
    expect(tokenOnRoot('--ground')).toBe('#17171a');
    expect(tokenOnRoot('--ink')).toBe('#e8e8e6');
    // ⚠️ The highlight goes DARKER, which is the direction a copied implementation
    // would get wrong.
    expect(tokenOnRoot('--hl-yellow')).toBe('#766801');
  });

  /**
   * ⛔ BOTH DIRECTIONS, and this is the one a `[data-theme="dark"]`-only implementation
   * fails: choosing LIGHT must win too. In jsdom there is no dark media query to
   * override, so what this proves is narrower — that the light values are still the ones
   * in force under an explicit light choice, rather than having been clobbered.
   */
  it('⛔ data-theme="light" keeps the light values', () => {
    stylesheetIn();
    document.documentElement.dataset.theme = 'light';

    expect(tokenOnRoot('--tc-red')).toBe('#b91c1c');
    expect(tokenOnRoot('--ground')).toBe('#fdfdfc');
    expect(tokenOnRoot('--hl-yellow')).toBe('#fef08a');
  });

  it('⛔ and switching back and forth is not a one-way trip', () => {
    stylesheetIn();
    document.documentElement.dataset.theme = 'dark';
    expect(tokenOnRoot('--ground')).toBe('#17171a');
    document.documentElement.dataset.theme = 'light';
    expect(tokenOnRoot('--ground')).toBe('#fdfdfc');
    document.documentElement.removeAttribute('data-theme');
    expect(tokenOnRoot('--ground')).toBe('#fdfdfc');
  });

  /**
   * ⭐ THE CONTROL FOR ALL OF THE ABOVE. Without the stylesheet, every token is the empty
   * string — so "the token equals the light value" would be false, but "the dark
   * selector applied" would be indistinguishable from a stylesheet that never loaded if
   * the assertions were written the other way round.
   */
  it('⛔ the control: with no stylesheet, nothing resolves', () => {
    expect(tokenOnRoot('--tc-red')).toBe('');
    document.documentElement.dataset.theme = 'dark';
    expect(tokenOnRoot('--tc-red')).toBe('');
  });
});
