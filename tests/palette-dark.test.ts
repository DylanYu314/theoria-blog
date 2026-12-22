import { describe, expect, it } from 'vitest';
import {
  CONTRAST_TARGET,
  DARK_BACKGROUND,
  DARK_INK,
  adjustForContrast,
  contrastRatio,
  isLegible,
  parseHex,
  rgbToHsl,
} from '../src/render/contrast';
import { paletteCss, paletteDarkRule, paletteRule } from '../src/render/palette';
import type { PaletteValue } from '../src/render/palette';

/**
 * ⭐ Issue #215, to ADR-0003's dark amendment as accepted.
 *
 * ⛔ THE ASSERTION IS CONTRAST, NOT PRESENCE, and the amendment says why: "the dark
 * block defines .tc-blue" is the lang/colspan/display mistake in a new hat — all three
 * were on the sanitiser's allowlist and all three were being stripped, two of them for
 * weeks. So every test here computes a ratio.
 *
 * ⚠️ And the fixture carries GENERATED values, `.tc-<hex>`, not only the eighteen named
 * ones. The amendment is explicit: those are the colours with nowhere to put a dark
 * variant, and a test over the named six would pass while every wheel-picked colour on
 * the blog was illegible.
 */

/** Colours a white page was designed for — every one of these is dark ink. */
const LIGHT_PAGE_INKS = ['#b91c1c', '#1d4ed8', '#7e22ce', '#15803d', '#c2410c', '#525252'];

/** Highlights: pale, and unreadable under the dark theme's light ink. */
const LIGHT_PAGE_HIGHLIGHTS = ['#fef08a', '#bbf7d0', '#bfdbfe', '#fecaca'];

const ratio = (a: string, b: string) => contrastRatio(parseHex(a)!, parseHex(b)!);

describe('the colour maths', () => {
  /** ⭐ Against the WCAG spec's own worked values, so the formula is not self-certified. */
  it('⛔ black on white is 21:1 and a colour against itself is 1:1', () => {
    expect(ratio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(ratio('#17171a', '#17171a')).toBeCloseTo(1, 5);
    expect(ratio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
  });

  it('is symmetric', () => {
    expect(ratio('#b91c1c', DARK_BACKGROUND)).toBeCloseTo(ratio(DARK_BACKGROUND, '#b91c1c'), 6);
  });

  it('a malformed hex is not legible and is returned unchanged', () => {
    expect(isLegible('nonsense', DARK_BACKGROUND)).toBe(false);
    expect(adjustForContrast('nonsense', DARK_BACKGROUND)).toBe('nonsense');
  });
});

describe('⛔ every text colour becomes legible on the dark page', () => {
  it.each(LIGHT_PAGE_INKS)('%s is unreadable on dark and is fixed', (hex) => {
    // ⭐ THE PREMISE. If this colour were already legible the test below would prove
    // nothing — so the fixture is asserted to actually need fixing.
    expect(
      ratio(hex, DARK_BACKGROUND),
      `${hex} is already legible on dark, so it is the wrong fixture`,
    ).toBeLessThan(CONTRAST_TARGET);

    const dark = adjustForContrast(hex, DARK_BACKGROUND);
    expect(ratio(dark, DARK_BACKGROUND)).toBeGreaterThanOrEqual(CONTRAST_TARGET);
  });

  /** ⚠️ Hue is preserved, or "legible" is satisfied by turning everything grey. */
  it('⛔ keeps the hue, so red stays red', () => {
    for (const hex of LIGHT_PAGE_INKS) {
      const before = rgbToHsl(parseHex(hex)!);
      const after = rgbToHsl(parseHex(adjustForContrast(hex, DARK_BACKGROUND))!);
      // Grey has no meaningful hue, so it is excluded from the comparison.
      if (before.s < 0.05) continue;
      expect(Math.abs(after.h - before.h), `${hex} changed hue`).toBeLessThan(0.02);
    }
  });

  /**
   * ⛔ BOTH DIRECTIONS, and this is the half only the second one catches: a derivation
   * that always moves is as wrong as one that never does. The amendment says so
   * explicitly.
   */
  it('⛔ leaves a colour that is already legible completely alone', () => {
    for (const hex of ['#a3b7c1', '#ffffff', '#e8e8e6', '#8ab4f8']) {
      expect(
        ratio(hex, DARK_BACKGROUND),
        `${hex} is not already legible, so it is the wrong fixture`,
      ).toBeGreaterThanOrEqual(CONTRAST_TARGET);
      expect(adjustForContrast(hex, DARK_BACKGROUND)).toBe(hex);
    }
  });
});

describe('⛔ a highlight is a BACKGROUND, so it goes the other way', () => {
  /**
   * ⛔ THE GENERALISATION THE AMENDMENT NEEDED. A2 says "raise lightness until the
   * contrast clears", which is right for text on a dark page. A highlight is read against
   * the page's light INK, and raising a pale yellow's lightness makes it whiter — less
   * readable, and it can never clear that pair however far it goes.
   */
  it.each(LIGHT_PAGE_HIGHLIGHTS)('%s darkens until the light ink reads on it', (hex) => {
    expect(ratio(hex, DARK_INK), `${hex} is the wrong fixture`).toBeLessThan(CONTRAST_TARGET);

    const dark = adjustForContrast(hex, DARK_INK);
    expect(ratio(dark, DARK_INK)).toBeGreaterThanOrEqual(CONTRAST_TARGET);

    // ⭐ And it really went DARKER, not lighter — the direction is the whole point.
    const before = rgbToHsl(parseHex(hex)!);
    const after = rgbToHsl(parseHex(dark)!);
    expect(after.l, `${hex} was lightened, which cannot work for a highlight`).toBeLessThan(
      before.l,
    );
  });

  /**
   * ⛔ And the wrong counterpart is demonstrably wrong, which is why this is not a
   * matter of taste: lightening a highlight toward the background leaves it illegible.
   */
  it('⛔ lightening a highlight would not have worked', () => {
    const lightened = adjustForContrast('#fef08a', DARK_BACKGROUND);
    // It is already legible against the BACKGROUND, so that target is a no-op...
    expect(lightened).toBe('#fef08a');
    // ...and the pair that matters is still unreadable.
    expect(ratio(lightened, DARK_INK)).toBeLessThan(CONTRAST_TARGET);
  });
});

describe('the generated stylesheet', () => {
  const entries: PaletteValue[] = [
    { kind: 'tc', value: '#b91c1c' },
    { kind: 'hl', value: '#fef08a' },
    { kind: 'fs', value: '1.25rem' },
  ];

  it('⛔ the light rules are byte-for-byte what they were', () => {
    // ⛔ No existing post may move. The amendment's whole claim is that this is additive.
    const css = paletteCss(entries);
    for (const entry of entries) {
      const light = paletteRule(entry)!;
      expect(css, `the light rule for ${entry.value} changed`).toContain(light);
    }
  });

  it('⛔ a dark block follows, inside a prefers-color-scheme query', () => {
    const css = paletteCss(entries);
    expect(css).toContain('@media(prefers-color-scheme:dark){');

    const dark = css.slice(css.indexOf('@media'));
    expect(dark).toContain(paletteDarkRule({ kind: 'tc', value: '#b91c1c' })!);
    expect(dark).toContain(paletteDarkRule({ kind: 'hl', value: '#fef08a' })!);
  });

  /** ⚠️ A font size is not a colour and gets no dark variant. */
  it('a size has no dark rule', () => {
    expect(paletteDarkRule({ kind: 'fs', value: '1.25rem' })).toBeNull();
    const dark = paletteCss(entries).slice(paletteCss(entries).indexOf('@media'));
    expect(dark).not.toContain('font-size');
  });

  /**
   * ⛔ THE ONE THAT WOULD CATCH THE OBVIOUS WRONG IMPLEMENTATION: a dark rule identical
   * to its light rule. That renders as no dark mode at all while every "the block
   * exists" assertion passes.
   */
  it('⛔ the dark rule differs from the light one', () => {
    for (const entry of [entries[0]!, entries[1]!]) {
      expect(paletteDarkRule(entry), `${entry.value} has no dark rule`).not.toBeNull();
      expect(paletteDarkRule(entry)).not.toBe(paletteRule(entry));
    }
  });

  /** ⭐ And the class name is the SAME in both, or the dark rule matches nothing. */
  it('⛔ both rules target the same class', () => {
    const entry = entries[0]!;
    const className = paletteRule(entry)!.slice(0, paletteRule(entry)!.indexOf('{'));
    expect(paletteDarkRule(entry)!.startsWith(className)).toBe(true);
  });

  /** ⚠️ No entries, no file — and specifically no empty media query. */
  it('an empty palette is still empty', () => {
    expect(paletteCss([])).toBe('');
  });

  /** A palette of sizes only produces no dark block rather than an empty one. */
  it('⛔ sizes only produces no empty @media block', () => {
    const css = paletteCss([{ kind: 'fs', value: '1.25rem' }]);
    expect(css).not.toContain('@media');
    expect(css).toContain('font-size');
  });

  /**
   * ⭐ #215 doubles the file, and the amendment measured that as acceptable: one rule was
   * 25 bytes, a light plus a dark is about 50, and a thousand colours across the blog's
   * whole history is 50 KB. This pins the order of magnitude rather than a byte count.
   */
  it('a colour costs about fifty bytes across both blocks', () => {
    const one = paletteCss([{ kind: 'tc', value: '#a3b7c1' }]);
    expect(one.length).toBeLessThan(120);
  });
});
