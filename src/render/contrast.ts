/**
 * ⭐ #215, implementing ADR-0003's dark-mode amendment. Colour maths, and nothing else.
 *
 * ⛔ A RATIO, NOT A PERCENTAGE. The amendment is explicit about why: "lighten by 40%" is
 * a magic number with no stopping rule and no way to be wrong, while a contrast target
 * is measurable, stops naturally, and makes the test an assertion about legibility.
 *
 * ⚠️ Its own file because it is pure arithmetic reached from both the generator and the
 * tests, and because palette.ts is reached from the EDITOR — the boundary that already
 * broke twice, with sharp and with aws4fetch. Nothing here imports anything.
 */

/** The dark theme's page background, from post.css's prefers-color-scheme block. */
export const DARK_BACKGROUND = '#17171a';

/** The dark theme's body ink, from the same block. */
export const DARK_INK = '#e8e8e6';

/** ⚠️ WCAG AA for body text. The amendment accepts this for everything — see below. */
export const CONTRAST_TARGET = 4.5;

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export function parseHex(hex: string): Rgb | null {
  const value = hex.trim().toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(value)) return null;
  return {
    r: parseInt(value.slice(1, 3), 16),
    g: parseInt(value.slice(3, 5), 16),
    b: parseInt(value.slice(5, 7), 16),
  };
}

const clampByte = (n: number) => Math.max(0, Math.min(255, Math.round(n)));

export function toHex({ r, g, b }: Rgb): string {
  const part = (n: number) => clampByte(n).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

/** WCAG relative luminance. ⚠️ The 0.03928 threshold and the 2.4 exponent are the spec's. */
export function relativeLuminance({ r, g, b }: Rgb): number {
  const channel = (raw: number) => {
    const c = raw / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** ⚠️ Symmetric, and always at least 1. A colour against itself is 1:1. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

export interface Hsl {
  h: number;
  s: number;
  l: number;
}

export function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) return { h: 0, s: 0, l };

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;

  return { h, s, l };
}

export function hslToRgb({ h, s, l }: Hsl): Rgb {
  if (s === 0) {
    const v = l * 255;
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return { r: channel(h + 1 / 3) * 255, g: channel(h) * 255, b: channel(h - 1 / 3) * 255 };
}

/**
 * Move `hex` along lightness, keeping hue and saturation, until it has at least
 * `target` contrast against `against` — or until it runs out of room.
 *
 * ⛔ THE DIRECTION IS DERIVED, NOT PASSED IN, and that is the generalisation the
 * amendment needed. A2 says "raise lightness until the contrast clears", which is right
 * for TEXT on a dark page: the counterpart is the #17171a background, so lightening is
 * the way away from it.
 *
 * ⚠️ It is WRONG for a HIGHLIGHT. A highlight is a background, and the thing that has to
 * read against it is the page's light ink — so raising a pale yellow's lightness makes it
 * whiter and the light text on it less readable, not more. Lightening can never clear
 * that pair.
 *
 * ⭐ So the rule is the amendment's principle stated properly: move AWAY from whatever
 * is on the other side of the contrast pair. Lighten when the counterpart is dark,
 * darken when it is light. One function, one target, both cases.
 */
export function adjustForContrast(hex: string, against: string, target = CONTRAST_TARGET): string {
  const colour = parseHex(hex);
  const counterpart = parseHex(against);
  if (!colour || !counterpart) return hex.trim().toLowerCase();

  // ⚠️ Already legible: return it UNCHANGED. A derivation that always moves is as wrong
  // as one that never does, and this is the half only the second direction catches.
  if (contrastRatio(colour, counterpart) >= target) return toHex(colour);

  const { h, s, l } = rgbToHsl(colour);
  // Away from the counterpart: if it is dark, go lighter; if light, go darker.
  const goLighter = relativeLuminance(counterpart) < 0.5;

  /**
   * ⚠️ A walk in small steps rather than a binary search, on purpose. Contrast is
   * monotonic in lightness only while the colour stays on the same side of the
   * counterpart, and a bisection that straddles the crossing point can settle on the
   * wrong side. Two hundred steps of 0.005 covers the whole range and is instant.
   */
  let best = toHex(colour);
  for (let step = 1; step <= 200; step += 1) {
    const moved = goLighter
      ? Math.min(1, l + step * 0.005)
      : Math.max(0, l - step * 0.005);
    const candidate = hslToRgb({ h, s, l: moved });
    best = toHex(candidate);
    if (contrastRatio(candidate, counterpart) >= target) return best;
    if (moved === 0 || moved === 1) break;
  }

  /**
   * ⚠️ Ran out of room. Pure white against #e8e8e6 cannot reach 4.5:1 whatever is done
   * to it, so the closest achievable value is returned rather than nothing — a missing
   * rule renders the text unstyled, which is worse than a low-contrast one.
   */
  return best;
}

/** True when `hex` is legible against `against`. For assertions, not for rendering. */
export function isLegible(hex: string, against: string, target = CONTRAST_TARGET): boolean {
  const colour = parseHex(hex);
  const counterpart = parseHex(against);
  if (!colour || !counterpart) return false;
  return contrastRatio(colour, counterpart) >= target;
}
