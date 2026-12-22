import { describe, expect, it } from 'vitest';
import { renderPost } from '../src/render/publish';
import { MIN_TOC_ENTRIES, headingIdsIn, shouldShowToc } from '../src/render/toc';
import type { TocEntry } from '../src/render/publish';

/**
 * ⭐ Issue #113. The TOC, reading time and word count were already rendered -
 * publish computes toc_json, word_count and reading_seconds, and the post page
 * shows them. What was missing was the control on the property that makes a
 * contents list WORK.
 */

const heading = (level: number, text: string) => ({
  type: 'heading',
  attrs: { level },
  content: [{ type: 'text', text }],
});
const para = (text: string) => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});
const doc = (content: unknown[]) => ({ type: 'doc', content });

describe('the TOC anchors match the heading anchors', () => {
  it('⛔ THE RULE — every TOC id exists as a heading id, in the same order', async () => {
    /**
     * ⚠️ I first wrote that this guards two INDEPENDENT deduplicators drifting
     * apart, and then tried to break it that way. It stayed green, because the
     * premise was wrong: `renderPost` does
     *
     *     const headingIds = toc.map((entry) => entry.id);
     *
     * so there is exactly ONE deduplicator and the renderer consumes its
     * output. They cannot disagree by construction, which is better than a test.
     *
     * ⭐ What this DOES guard is that coupling. Replacing `headingIds` with a
     * list the renderer derives for itself turns it red - and that is the
     * refactor which would make divergence possible again. The failure would be
     * invisible: the page renders perfectly, the contents list looks right, and
     * every link does nothing.
     */
    const rendered = await renderPost(
      doc([
        heading(2, 'Setup'),
        para('a'),
        heading(2, 'Setup'),
        para('b'),
        heading(3, 'Setup'),
        para('c'),
        heading(2, 'Notes on CSS'),
        para('d'),
        // ⭐ Differs only by case, so it collides after slugifying - the case
        // the two deduplicators are most likely to disagree about.
        heading(2, 'notes on css'),
      ]),
    );

    const tocIds = rendered.tocJson.map((e: TocEntry) => e.id);
    const htmlIds = headingIdsIn(rendered.html);

    // The control, first: there ARE ids to compare. Two empty lists are equal.
    expect(tocIds.length).toBe(5);
    expect(htmlIds.length).toBe(5);

    expect(tocIds).toEqual(htmlIds);
  });

  it('⛔ and they are unique, or two headings share an anchor', async () => {
    const rendered = await renderPost(
      doc([heading(2, 'Same'), heading(2, 'Same'), heading(2, 'Same')]),
    );
    const ids = headingIdsIn(rendered.html);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
  });

  it('⚠️ headingIdsIn actually finds ids — the control for the control', () => {
    // If this returned [] for everything, "the toc matches the html" would be
    // true whenever the toc was empty too.
    expect(headingIdsIn('<h2 id="a">A</h2><h3 id="b">B</h3>')).toEqual(['a', 'b']);
    expect(headingIdsIn('<p>no headings here</p>')).toEqual([]);
  });
});

describe('when a contents list is worth showing', () => {
  const entry = (id: string): TocEntry => ({ id, level: 2, text: id });

  it('⛔ no headings — no TOC', () => {
    expect(shouldShowToc([])).toBe(false);
  });

  it('⚠️ ONE heading — still no TOC, because it duplicates what is already on screen', () => {
    expect(shouldShowToc([entry('only')])).toBe(false);
  });

  it('⭐ THE CONTROL — two headings DO get one', () => {
    // Without this, shouldShowToc could `return false` always and both
    // assertions above would pass. That is the whole trap: "no TOG appeared"
    // is an empty result.
    expect(shouldShowToc([entry('a'), entry('b')])).toBe(true);
    expect(MIN_TOC_ENTRIES).toBe(2);
  });
});

describe('reading time and word count', () => {
  it('⚠️ are derived from the text, asserted against a known length', async () => {
    // 60 words of real text, so the numbers are checked against something I
    // counted rather than against themselves.
    const words = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
    const rendered = await renderPost(doc([para(words)]));

    expect(rendered.wordCount).toBe(60);
    // A plausible reading speed, not an exact formula - the point is that it
    // scales with the text and is not zero.
    expect(rendered.readingSeconds).toBeGreaterThan(0);
    expect(rendered.readingSeconds).toBeLessThan(120);
  });

  it('⛔ a longer post reads longer — the relationship, not the constant', async () => {
    const short = await renderPost(doc([para('one two three four five')]));
    const long = await renderPost(
      doc([para(Array.from({ length: 500 }, (_, i) => `w${i}`).join(' '))]),
    );
    expect(long.wordCount).toBeGreaterThan(short.wordCount);
    expect(long.readingSeconds).toBeGreaterThan(short.readingSeconds);
  });
});
