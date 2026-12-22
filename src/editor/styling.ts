/**
 * The finite palettes behind font size, colour, highlight and alignment (#121).
 *
 * ⛔ WHY THESE ARE FIXED LISTS AND NOT A COLOUR PICKER.
 *
 * §2.4 step 6: at publish, inline styles become allowlisted classes so the
 * PUBLIC CSP can drop 'unsafe-inline' from style-src. A class can only exist for
 * a value I know about in advance. An arbitrary `#a3b7c1` has no class, so it
 * would either keep its inline style - defeating the entire point - or lose its
 * colour silently.
 *
 * So a free colour picker and a CSP without 'unsafe-inline' are mutually
 * exclusive, and the plan picked the CSP. §2.4's `^#[0-9a-fA-F]{6}$` validates
 * the SHAPE of a stored attribute; this list is what makes it renderable.
 *
 * ⭐ One source for all four consumers: the editor toolbar offers these, the
 * publish validation accepts these, the renderer maps these to classes, and the
 * stylesheet defines exactly these. A fifth list would be a fifth thing to
 * disagree.
 */

/** `font-size` values the editor offers. rem, so they scale with the reader's setting. */
export const FONT_SIZES = ['0.875rem', '1rem', '1.25rem', '1.5rem'] as const;
export type FontSize = (typeof FONT_SIZES)[number];

export const FONT_SIZE_CLASS: Record<string, string> = {
  '0.875rem': 'fs-sm',
  '1rem': 'fs-md',
  '1.25rem': 'fs-lg',
  '1.5rem': 'fs-xl',
};

/**
 * ⚠️ Lower-case hex, six digits, no shorthand. The renderer lower-cases before
 * looking up, so `#FF0000` from a paste still matches - but the canonical form
 * written here is what the stylesheet and the toolbar use.
 */
export const TEXT_COLOURS = ['#b91c1c', '#c2410c', '#15803d', '#1d4ed8', '#7e22ce', '#525252'] as const;

export const TEXT_COLOUR_CLASS: Record<string, string> = {
  '#b91c1c': 'tc-red',
  '#c2410c': 'tc-orange',
  '#15803d': 'tc-green',
  '#1d4ed8': 'tc-blue',
  '#7e22ce': 'tc-purple',
  '#525252': 'tc-grey',
};

/** ⭐ multicolor highlight - §2.4 names `highlight` with `multicolor: true`. */
export const HIGHLIGHT_COLOURS = ['#fef08a', '#bbf7d0', '#bfdbfe', '#fbcfe8', '#e5e5e5'] as const;

export const HIGHLIGHT_CLASS: Record<string, string> = {
  '#fef08a': 'hl-yellow',
  '#bbf7d0': 'hl-green',
  '#bfdbfe': 'hl-blue',
  '#fbcfe8': 'hl-pink',
  '#e5e5e5': 'hl-grey',
};

export const TEXT_ALIGNMENTS = ['left', 'center', 'right'] as const;
export type TextAlignment = (typeof TEXT_ALIGNMENTS)[number];

export const TEXT_ALIGN_CLASS: Record<string, string> = {
  left: 'ta-left',
  center: 'ta-center',
  right: 'ta-right',
};

/** Every class this module can produce - the stylesheet must define all of them. */
export function allStyleClasses(): string[] {
  return [
    ...Object.values(FONT_SIZE_CLASS),
    ...Object.values(TEXT_COLOUR_CLASS),
    ...Object.values(HIGHLIGHT_CLASS),
    ...Object.values(TEXT_ALIGN_CLASS),
  ].sort();
}
