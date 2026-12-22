/**
 * The FACTS about image variants, with no dependency on sharp (#112).
 *
 * ⛔ THIS FILE EXISTS BECAUSE OF A REAL BUILD FAILURE. `blog-image.ts` needs the
 * variant widths, and `extensions.ts` imports it, and the client editor imports
 * that — so importing them from `variants.ts` dragged **sharp**, a native Node
 * module, into the browser bundle. `next build` fails with `detect-libc`
 * needing `node:fs`.
 *
 * ⚠️ Types and tests did not catch it. `tsc`, `lint` and the whole suite passed;
 * only `next build` sees the client/server boundary, and I had stopped running
 * it. CI caught it.
 *
 * ⭐ So: the numbers and the pure functions live here, and everything that needs
 * libvips lives in `variants.ts`. Nothing in this file may import sharp, and a
 * test asserts the editor cannot reach it.
 */

/**
 * ⚠️ Widths, not "sizes". A variant WIDER than the original is an upscale — more
 * bytes for a blurrier picture — so anything at or above the source width is
 * skipped rather than generated.
 */
export const VARIANT_WIDTHS = [400, 800, 1200, 1600] as const;

/** ⭐ One format. AVIF is smaller but costs far more CPU on a 1 vCPU box. */
export const VARIANT_FORMAT = 'webp' as const;

/**
 * ⛔ The cap that actually bounds memory, and it is not the upload size cap.
 * A well-compressed 48-megapixel image sails under 10 MB and decodes to more
 * than half a 384 MB container. Measured — see variants.ts.
 */
export const MAX_INPUT_PIXELS = 24_000_000;

/** `posts/2026/09/01ABC.png` + `-800.webp` → `posts/2026/09/01ABC-800.webp`. */
export function variantKey(originalKey: string, suffix: string): string {
  return originalKey.replace(/\.[a-z0-9]+$/i, '') + suffix;
}

/**
 * ⭐ #334. The widths that are actually WRITTEN for an original this wide — the
 * one rule `processImage` writes by and `variantSrcset` reads by.
 *
 * ⛔ Two copies of this rule shipped grey squares. The writer skipped anything
 * wider than the original while the srcset listed all four, so an 800px picture
 * offered 1200w and 1600w candidates that were never written — and a browser that
 * picks a missing candidate does NOT fall back to `src`. Measured in Chromium and
 * Firefox: `naturalWidth` 0, and the reserved box painted `--surface`.
 */
export function writtenWidths(sourceWidth: number): number[] {
  return VARIANT_WIDTHS.filter((width) => width <= sourceWidth);
}

/**
 * The `srcset` a reader gets, derived from the original's URL and width.
 *
 * ⛔ Derived, never stored. A stored list is a second copy of the same fact, and
 * the day a variant is added the two disagree — with the post silently pointing
 * at a width that was never written, or missing one that was.
 *
 * ⚠️ Returns '' when the URL has no extension to replace, or when the width is
 * unknown — then nothing says which variants exist, and `src` always does. An
 * empty srcset is omitted by the caller rather than emitted empty, because
 * `srcset=""` makes some browsers ignore `src` too — the image disappears entirely.
 *
 * ⭐ #334. When widths were skipped, the original goes in at its own width: with
 * `w` descriptors the browser never considers `src`, so without it a 1000px
 * picture would never be shown sharper than its 800px variant.
 */
export function variantSrcset(src: string, sourceWidth: number): string {
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return '';
  }
  if (!/\.[a-z0-9]+$/i.test(url.pathname)) return '';
  if (!Number.isFinite(sourceWidth) || sourceWidth <= 0) return '';

  const widths = writtenWidths(sourceWidth);
  const candidates = widths.map((width) => {
    const variant = new URL(url.toString());
    variant.pathname = variantKey(url.pathname, `-${width}.${VARIANT_FORMAT}`);
    return `${variant.toString()} ${width}w`;
  });
  if (widths.length < VARIANT_WIDTHS.length && !widths.includes(sourceWidth)) {
    candidates.push(`${url.toString()} ${sourceWidth}w`);
  }
  return candidates.join(', ');
}
