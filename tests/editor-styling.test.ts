import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hasInlineStyle, inlineStyleToClass } from '../src/render/inline-style';
import {
  FONT_SIZES,
  HIGHLIGHT_COLOURS,
  TEXT_ALIGNMENTS,
  TEXT_COLOURS,
  allStyleClasses,
} from '../src/editor/styling';
import { POST_STYLESHEET_FILE } from '../src/render/stylesheet';

/**
 * ⭐ Issue #121. §2.4 step 6 is the reason this matters: inline styles become
 * allowlisted classes at publish, so the PUBLIC CSP can drop 'unsafe-inline'
 * from style-src. Ship the extensions without the mapping and Phase 7 cannot
 * drop it without re-rendering every post ever published.
 */

const PUBLIC_CSS = POST_STYLESHEET_FILE;

describe('style → class', () => {
  it('⛔ THE RULE — no style attribute survives', () => {
    const html =
      '<p style="text-align: center">' +
      '<span style="font-size: 1.25rem; color: #b91c1c">big red</span>' +
      '<mark style="background-color: #fef08a">lit</mark></p>';
    const out = inlineStyleToClass(html);

    expect(hasInlineStyle(out)).toBe(false);

    // ⭐ THE CONTROL: the classes are actually THERE. An empty string has no
    // style attribute either, and so does a function that dropped everything.
    // ⚠️ #149: derived from the value now, not looked up — see ADR-0003.
    expect(out).toContain('ta-center');
    expect(out).toContain('fs-1-25rem');
    expect(out).toContain('tc-b91c1c');
    expect(out).toContain('hl-fef08a');
  });

  /**
   * ⭐ #149. This is the change, as an assertion: a colour I never wrote down is
   * renderable now, because the class is a function of the value.
   */
  it('⭐ any six-digit hex gets a class of its own', () => {
    const out = inlineStyleToClass('<span style="color: #a3b7c1">x</span>');
    expect(hasInlineStyle(out)).toBe(false);
    expect(out).toContain('tc-a3b7c1');
  });

  /**
   * ⛔ AND IT STILL FAILS CLOSED. The question moved from "in the list" to "the
   * right shape", and everything of the wrong shape is still dropped — losing a
   * span its colour rather than the page its CSP.
   */
  it.each([
    ['color: red', 'a keyword is not a hex value'],
    ['color: #abc', 'shorthand hex — three digits, not six'],
    ['color: rgba(1, 2, 3, 0.5)', 'translucent — no six-digit hex says it (#191 allows only opaque rgb)'],
    ['color: hsl(1, 2%, 3%)', 'a colour function other than rgb()'],
    ['color: #a3b7c1z', 'not hex at all'],
    ['font-size: 12px', 'px does not scale with the reader'],
    ['font-size: 99rem', 'outside the bounds'],
    ['font-size: 0.1rem', 'below the bounds'],
  ])('⛔ drops %s (%s)', (declaration) => {
    const out = inlineStyleToClass(`<span style="${declaration}">x</span>`);
    expect(hasInlineStyle(out)).toBe(false);
    expect(out).toBe('<span>x</span>');
  });

  it('accepts either case of hex, because a paste can produce either', () => {
    expect(inlineStyleToClass('<span style="color: #B91C1C">x</span>')).toContain('tc-b91c1c');
  });

  it('⛔ still maps Shiki, which used this first', () => {
    const out = inlineStyleToClass('<span style="color:var(--shiki-token-keyword)">const</span>');
    expect(out).toContain('sk-token-keyword');
    expect(hasInlineStyle(out)).toBe(false);
  });

  it('merges with an existing class rather than replacing it', () => {
    const out = inlineStyleToClass('<p class="lede" style="text-align: right">x</p>');
    expect(out).toContain('lede');
    expect(out).toContain('ta-right');
  });
});

describe('the stylesheet', () => {
  it('⛔ defines EVERY class the palettes can produce', () => {
    /**
     * ⚠️ The failure this catches is invisible: `.fs-lg` emitted with no rule
     * behind it renders exactly like no class at all, and every other test in
     * this file still passes. The mapping would be perfect and the page plain.
     */
    const css = readFileSync(PUBLIC_CSS, 'utf8');
    const missing = allStyleClasses().filter((name) => !css.includes(`.${name} {`));
    expect(missing).toEqual([]);
  });

  it('⛔ found classes to check — the control', () => {
    // Without this, an empty palette would make the assertion above trivially
    // true, which is indistinguishable from a complete stylesheet.
    expect(allStyleClasses().length).toBe(
      FONT_SIZES.length + TEXT_COLOURS.length + HIGHLIGHT_COLOURS.length + TEXT_ALIGNMENTS.length,
    );
    expect(allStyleClasses().length).toBeGreaterThanOrEqual(15);
  });

  it('⚠️ every class name is unique across the four palettes', () => {
    const all = allStyleClasses();
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('the palettes', () => {
  it('⛔ every colour is a lower-case six-digit hex', () => {
    // §2.4 step 3's shape rule. Shorthand (#fff) would not match the lookup.
    for (const colour of [...TEXT_COLOURS, ...HIGHLIGHT_COLOURS]) {
      expect(colour).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('⚠️ text colours and highlight colours do not overlap', () => {
    // They map to different properties; sharing a value would make one of the
    // two lookups unreachable.
    const overlap = TEXT_COLOURS.filter((c) => (HIGHLIGHT_COLOURS as readonly string[]).includes(c));
    expect(overlap).toEqual([]);
  });
});
