/**
 * ⭐ #149, implementing ADR-0003. Any colour and any size, with `style-src
 * 'self'` untouched.
 *
 * ⛔ THE CLASS NAME IS A FUNCTION OF THE VALUE, not a lookup.
 *
 *     #a3b7c1   →  tc-a3b7c1
 *     #fef08a   →  hl-fef08a
 *     1.25rem   →  fs-1-25rem
 *
 * The CSP requires every style to arrive in a stylesheet served from this
 * origin. It says nothing about who wrote that stylesheet, or when — a
 * stylesheet generated at publish is as much `'self'` as one I typed. That is
 * the whole insight, and it is why the fixed palettes were never a requirement
 * of the CSP, only of the implementation.
 *
 * ⛔ IT STILL FAILS CLOSED. The question changed from "is this value in the
 * table" to "is this value the right SHAPE", and a value of the wrong shape gets
 * no class, exactly as before — so the declaration is dropped and the span loses
 * its colour, never the page its CSP.
 *
 * ⚠️ The eighteen named classes (`tc-red`, `fs-lg`) are NOT produced here any
 * more, and their rules stay in post.css regardless: rendered HTML is stored at
 * publish, so every post already published references them and they would break
 * the day that table was deleted. This is additive.
 */

import { DARK_BACKGROUND, DARK_INK, adjustForContrast } from './contrast';

export type PaletteKind = 'tc' | 'hl' | 'fs';

export interface PaletteValue {
  kind: PaletteKind;
  value: string;
}

/** ⚠️ Lower-case, six digits, no shorthand — a paste can produce either case. */
export const HEX_COLOUR = /^#[0-9a-f]{6}$/;

/**
 * ⚠️ BOUNDED, and in rem so it scales with the reader's own font setting.
 *
 * ⛔ The bounds are not decoration. `font-size: 9999rem` is a shape-valid value
 * that would render one word across a screen and push everything else off it,
 * and the old fixed list made that impossible by accident rather than on
 * purpose.
 */
export const FONT_SIZE_REM = /^(\d{1,2})(?:\.(\d{1,3}))?rem$/;
export const MIN_FONT_REM = 0.5;
export const MAX_FONT_REM = 4;

/**
 * ⭐ #191. `rgb(163, 183, 193)` is the same colour as `#a3b7c1`, and a paste can
 * produce it: measured in Chrome 149, `element.style.color` on a span written as
 * `color: #a3b7c1` reads back `rgb(163, 183, 193)`, and Tiptap falls back to that
 * property whenever the raw `style` text does not name the colour.
 *
 * ⛔ Integers 0-255 and exactly three of them. No alpha — a translucent colour has
 * no six-digit hex, and rounding it to an opaque one would publish a colour I did
 * not choose — and no percentages, which nothing I paste from produces.
 */
const RGB_COLOUR = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/;

/**
 * The one spelling of a colour: lower-case six-digit hex, or null.
 *
 * ⚠️ Both spellings MUST come out identical, or one colour gets two classes and
 * two rules in the generated palette and the dedupe stops working.
 */
export function canonicalColour(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (HEX_COLOUR.test(v)) return v;

  const rgb = v.match(RGB_COLOUR);
  if (!rgb) return null;
  const channels = rgb.slice(1, 4).map(Number);
  if (channels.some((c) => c > 255)) return null;
  return `#${channels.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

export function isPaletteColour(value: string): boolean {
  return canonicalColour(value) !== null;
}

export function isPaletteSize(value: string): boolean {
  const v = value.trim().toLowerCase();
  if (!FONT_SIZE_REM.test(v)) return false;
  const rem = Number(v.slice(0, -3));
  return Number.isFinite(rem) && rem >= MIN_FONT_REM && rem <= MAX_FONT_REM;
}

/**
 * The class for a value, or null if the value is not one I can render.
 *
 * ⚠️ Total and pure. There is no registry to keep in step, which is the point:
 * the mapping cannot fall out of date with itself.
 */
export function paletteClass(kind: PaletteKind, value: string): string | null {
  const v = value.trim().toLowerCase();
  if (kind === 'fs') return isPaletteSize(v) ? `fs-${v.replace(/\./g, '-')}` : null;
  const hex = canonicalColour(v);
  return hex ? `${kind}-${hex.slice(1)}` : null;
}

/**
 * ⚠️ The reverse, used to read back what a rendered page actually uses. It must
 * NOT match the named classes — `tc-red` is a legacy rule that lives in
 * post.css, and pulling it in here would put a duplicate rule in the generated
 * file for a colour that already has one.
 */
const USED_CLASS = /\b(tc|hl)-([0-9a-f]{6})\b|\bfs-(\d{1,2}(?:-\d{1,3})?rem)\b/g;

/**
 * ⭐ Read off the FINAL html — the bytes a reader is served — rather than
 * collected while rendering.
 *
 * ⛔ This is deliberate. If the sanitiser strips a class, the value must not be
 * recorded: a rule in the palette for a class no page carries is harmless, but
 * believing a colour is covered when the element carrying it was removed is the
 * `lang`/`colspan` failure again. Reading the result answers the question the
 * mechanism cannot.
 */
export function palettesUsedIn(html: string): PaletteValue[] {
  const found = new Map<string, PaletteValue>();
  for (const match of html.matchAll(USED_CLASS)) {
    const [, colourKind, hex, size] = match;
    const entry: PaletteValue | null =
      colourKind && hex
        ? { kind: colourKind as PaletteKind, value: `#${hex}` }
        : size
          ? { kind: 'fs', value: size.replace(/-/g, '.') }
          : null;
    if (entry) found.set(`${entry.kind}:${entry.value}`, entry);
  }
  return [...found.values()].sort((a, b) =>
    a.kind === b.kind ? a.value.localeCompare(b.value) : a.kind.localeCompare(b.kind),
  );
}

/** One rule. ⚠️ 25 bytes — measured, and the reason this is affordable at all. */
export function paletteRule(entry: PaletteValue): string | null {
  const className = paletteClass(entry.kind, entry.value);
  if (!className) return null;
  const value = canonicalColour(entry.value) ?? entry.value.trim().toLowerCase();
  if (entry.kind === 'tc') return `.${className}{color:${value}}`;
  if (entry.kind === 'hl') return `.${className}{background-color:${value}}`;
  return `.${className}{font-size:${value}}`;
}

/**
 * ⭐ #215, ADR-0003's dark amendment. The same class, the colour DERIVED.
 *
 * ⛔ Nothing new is stored. The amendment's A1 follows from §1: if the class is already
 * a pure function of the hex, so is its dark variant — so every value already in
 * `palette_values` gains one the moment this function exists. No column, no migration,
 * no backfill. I proposed all three before working that through.
 *
 * ⚠️ THE COUNTERPART DIFFERS BY KIND, which is the generalisation A2 needed. A text
 * colour is read against the dark page BACKGROUND, so it lightens away from it. A
 * highlight IS a background and is read against the page's dark-mode INK, so it darkens
 * away from that — lightening a pale yellow makes light text on it less readable, not
 * more, and can never clear the pair. See adjustForContrast.
 *
 * ⚠️ `fs` has no dark variant: a font size is not a colour.
 */
export function paletteDarkRule(entry: PaletteValue): string | null {
  const className = paletteClass(entry.kind, entry.value);
  if (!className) return null;
  const value = canonicalColour(entry.value) ?? entry.value.trim().toLowerCase();

  if (entry.kind === 'tc') {
    return `.${className}{color:${adjustForContrast(value, DARK_BACKGROUND)}}`;
  }
  if (entry.kind === 'hl') {
    return `.${className}{background-color:${adjustForContrast(value, DARK_INK)}}`;
  }
  return null;
}

/**
 * The whole generated stylesheet.
 *
 * ⚠️ A value of the wrong shape produces no rule rather than a broken one —
 * fail closed, in the file as well as in the converter. It cannot normally
 * happen, because only shape-checked values are ever stored; it can happen if a
 * row is written by hand.
 *
 * ⭐ #215 adds a dark block after the light rules. ⚠️ Only the `@media` form for now:
 * A4's `[data-theme="dark"]` selectors arrive with the toggle that sets the attribute,
 * because a rule nothing can match is a rule nothing can test — the #149 lesson, where
 * deleting the `<link>` left 84 assertions green.
 */
export function paletteCss(entries: readonly PaletteValue[]): string {
  const rules = entries.map(paletteRule).filter((rule): rule is string => rule !== null);
  if (rules.length === 0) return '';

  const dark = entries.map(paletteDarkRule).filter((rule): rule is string => rule !== null);
  const light = `${rules.join('\n')}\n`;
  if (dark.length === 0) return light;

  return `${light}@media(prefers-color-scheme:dark){\n${dark.join('\n')}\n}\n`;
}

/**
 * ⛔ THE HASH LIVES IN palette-url.ts, not here, and that is load-bearing.
 *
 * This module is reached from the EDITOR — the toolbar needs the shape rules to
 * know what it may offer — and hashing needs `node:crypto`. A node builtin in
 * the browser bundle is the same mistake as sharp and aws4fetch, twice caught
 * already, so the two halves are separate files and the boundary test asserts
 * it.
 */
