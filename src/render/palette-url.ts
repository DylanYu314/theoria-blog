import { createHash } from 'node:crypto';

/**
 * ⛔ VERSIONED BY ITS OWN CONTENT, never by GIT_SHA. #149, ADR-0003.
 *
 * post.css is `?v=<GIT_SHA>` and served immutable for a year, which is only safe
 * because its bytes change when the image does. The moment PUBLISHING can change
 * a stylesheet, versioning it by the build is wrong: a new colour would change
 * the bytes and not the url, and every reader holding the old file would render
 * that colour as nothing — for a year, with nothing to notice it.
 *
 * ⚠️ SEPARATE FROM palette.ts because this needs `node:crypto` and that module
 * is reached from the browser. Same split, and the same reason, as
 * upload-limits.ts and image-widths.ts.
 */

export const PALETTE_PATH = '/palette.css';

export function paletteVersion(css: string): string {
  return createHash('sha256').update(css).digest('hex').slice(0, 12);
}

export function paletteHref(css: string): string {
  return `${PALETTE_PATH}?v=${paletteVersion(css)}`;
}
