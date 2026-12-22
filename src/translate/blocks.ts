import { editorSchema } from '@/editor/extensions';
import type { JsonNode } from './tagged';

/**
 * ⭐ #347. Which block of one document stands beside which block of another. Pure.
 *
 * Not by counting: splitting one Chinese paragraph would put everything after it beside
 * the wrong English. By KIND, in order — heading, paragraph, code — so a split shifts
 * things only as far as the next heading or picture.
 */

/** A document as the editor would write it, so two spellings of one document are equal. */
export function normalBlocks(doc: JsonNode): JsonNode[] {
  const blocks = (editorSchema.nodeFromJSON(doc).toJSON() as JsonNode).content ?? [];
  // ⚠️ The editor adds an empty last paragraph by itself, somewhere to click below a
  // picture. That is not me editing.
  let end = blocks.length;
  while (end > 0 && blocks[end - 1]!.type === 'paragraph' && !blocks[end - 1]!.content?.length) end--;
  return blocks.slice(0, end);
}

export const sameDoc = (a: JsonNode, b: JsonNode) => JSON.stringify(normalBlocks(a)) === JSON.stringify(normalBlocks(b));

export const kindOf = (block: JsonNode) => (block.type === 'heading' ? `heading ${String(block.attrs?.level)}` : block.type);

/** Past this the table is too big to build while I type; what is left is then matched by position. */
const MOST = 4_000_000;

/** The longest run of equal things in order: for each of `a`, its index in `b`, or -1. */
export function matches(a: string[], b: string[]): number[] {
  // The same start and the same end need no table, and are most of a long post.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const middle = matchMiddle(a.slice(start, a.length - end), b.slice(start, b.length - end));
  return [
    ...a.slice(0, start).map((_, i) => i),
    ...middle.map((at) => (at === -1 ? -1 : at + start)),
    ...a.slice(a.length - end).map((_, i) => b.length - end + i),
  ];
}

function matchMiddle(a: string[], b: string[]): number[] {
  const n = a.length;
  const m = b.length;
  // ⛔ Only where they are equal: "matched" has to mean the same, or a change goes unsaid.
  if (n * m > MOST) return a.map((text, i) => (text === b[i] ? i : -1));
  const width = m + 1;
  const best = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      best[i * width + j] =
        a[i] === b[j] ? best[(i + 1) * width + j + 1]! + 1 : Math.max(best[(i + 1) * width + j]!, best[i * width + j + 1]!);
    }
  }
  const out = new Array<number>(n).fill(-1);
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (a[i] === b[j]) out[i++] = j++;
    else if (best[(i + 1) * width + j]! >= best[i * width + j + 1]!) i++;
    else j++;
  }
  return out;
}

/** For each of `a`, the block of `b` to put beside it. One with no match stays with the one before. */
export function beside(a: string[], b: string[]): number[] {
  let last = 0;
  return matches(a, b).map((at) => (at === -1 ? last : (last = at)));
}

/** What changed from `before` to `after`: the indexes in `after`, and how many simply went. */
export function changedBlocks(before: JsonNode, after: JsonNode): { changed: number[]; removed: number } {
  const text = (doc: JsonNode) => normalBlocks(doc).map((block) => JSON.stringify(block));
  const was = text(before);
  const found = matches(text(after), was);
  const changed = found.flatMap((at, i) => (at === -1 ? [i] : []));
  const gone = was.length - (found.length - changed.length);
  return { changed, removed: Math.max(0, gone - changed.length) };
}
