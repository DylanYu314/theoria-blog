/**
 * ⭐ #354. A picture at any width, as a whole percent of the text column.
 *
 * ⛔ A CLASS, never an inline style: the CSP refuses `style=` and the sanitiser strips
 * it. So post.css holds one rule for every percent, and the canvas gets the same ones
 * from `imageWidthRules()`. A test compares every one of them.
 *
 * ⚠️ Written in rem of the 40rem column and not in percent of the screen. "30%" of a
 * phone would be a thumbnail; as 12rem it stays readable, and never overflows.
 */
export const MIN_IMAGE_SCALE = 10;
export const MAX_IMAGE_SCALE = 100;
export const COLUMN_REM = 40;

export function scaleToRem(scale: number): number {
  return Math.round(scale * COLUMN_REM) / 100;
}

/** The nearest percent the stylesheet has a rule for. */
export function clampScale(percent: number): number {
  return Math.min(MAX_IMAGE_SCALE, Math.max(MIN_IMAGE_SCALE, Math.round(percent)));
}

export function isImageScale(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_IMAGE_SCALE && value <= MAX_IMAGE_SCALE;
}

/** What `data-scale` says, or null: no width of its own, so the named size applies. */
export function parseScale(value: string | null): number | null {
  const scale = value === null || value.trim() === '' ? NaN : Number(value);
  return isImageScale(scale) ? scale : null;
}

/**
 * The figure's classes, for the reader and for the canvas alike.
 *
 * ⛔ A width of its own REPLACES the named size's class. With both, `blogimage-wide`'s
 * negative margins would drag a 30% picture out of the column.
 */
export function imageClasses(attrs: { size: string; align: string; scale?: number | null }): string {
  const width = isImageScale(attrs.scale) ? `w${attrs.scale}` : attrs.size;
  return `blogimage blogimage-${width} blogimage-align-${attrs.align}`;
}

/** The `sizes` a browser picks a file by. A small picture should download a small one. */
export function imageSizes(attrs: { size: string; scale?: number | null }): string {
  const rem = isImageScale(attrs.scale) ? scaleToRem(attrs.scale) : attrs.size === 'inline' ? COLUMN_REM / 2 : COLUMN_REM;
  return `(max-width: ${rem}rem) 100vw, ${rem}rem`;
}

/** One rule per percent, for a stylesheet that is a string. */
export function imageWidthRules(prefix: string): string {
  const rules: string[] = [];
  for (let scale = MIN_IMAGE_SCALE; scale <= MAX_IMAGE_SCALE; scale++) {
    rules.push(`${prefix} .blogimage-w${scale} { max-width: ${scaleToRem(scale)}rem; }`);
  }
  return rules.join('\n');
}
