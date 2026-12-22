import type { TocEntry } from './publish';

/**
 * Whether a post gets a table of contents (#113).
 *
 * ⛔ A named function rather than `post.toc.length > 1` inline in the page,
 * because the threshold is a judgement I want written down and tested: a
 * contents list with ONE entry is noise - it duplicates the heading that is
 * already visible a few lines below it.
 *
 * ⚠️ So a post with exactly one heading correctly renders no TOC, which looks
 * identical to a post where the TOC broke. That is why the test asserts both
 * directions.
 */
export const MIN_TOC_ENTRIES = 2;

export function shouldShowToc(toc: TocEntry[]): boolean {
  return toc.length >= MIN_TOC_ENTRIES;
}

/**
 * ⭐ The ids a rendered document's headings actually carry.
 *
 * This exists so a test can compare them against `toc_json`. The TOC and the
 * headings are produced by two different pieces of code - extractToc() and the
 * heading renderer - and they dedupe collisions independently. If they ever
 * disagree, every link in the contents list points at an anchor that does not
 * exist, and the page still renders perfectly.
 */
export function headingIdsIn(html: string): string[] {
  return [...html.matchAll(/<h[2-4][^>]*\sid="([^"]*)"/g)].map((m) => m[1]!);
}
