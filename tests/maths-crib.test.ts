import { describe, expect, it } from 'vitest';
import { MATHS_CRIB, referenceEntries } from '../src/editor/reference';
import { renderPost } from '../src/render/publish';

/**
 * ⭐ Issue #231. I asked, after two days of using the editor: *"for math, how do I type
 * the symbol like alpha?"* It had worked all along — and `reference.ts`'s only two maths
 * examples were `x^2` and `x^2 + y^2`, with nothing anywhere mentioning a backslash.
 *
 * ⚠️ `x^2` is the worst possible example, because it is the one formula you can write
 * knowing no LaTeX at all. It teaches nothing and implies there is nothing to learn.
 *
 * ⭐ This is #146 in a new place, and #146's own note says it: *the document whose job is
 * saying what exists was the thing telling me it did not.*
 *
 * ⛔ SO EVERY CRIB ENTRY IS RENDERED THROUGH THE REAL PIPELINE. An example that does not
 * work is worse than no example: it teaches a thing that fails, and the reader has no way
 * to know which half was wrong. A reference is a promise about the editor, and this is what
 * keeps it honest — the same reason `editor-reference-examples.test.ts` exists for the
 * schema-keyed list.
 */

const doc = (latex: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex } }] }],
});

describe('the maths crib', () => {
  /** ⭐ The control: a crib that enumerates nothing passes every assertion below. */
  it('⛔ has entries at all', () => {
    expect(MATHS_CRIB.length).toBeGreaterThanOrEqual(10);
    for (const entry of MATHS_CRIB) {
      expect(entry.label.trim(), 'an entry has no label').not.toBe('');
      expect(entry.latex.trim(), `${entry.label} has no latex`).not.toBe('');
    }
  });

  /**
   * ⛔ THE POINT OF THE ISSUE. Most of these have to be backslash commands, or the crib
   * fails to teach the one thing I could not discover — that commands exist at all.
   */
  it('⛔ most entries are backslash commands', () => {
    const commands = MATHS_CRIB.filter((e) => e.latex.includes('\\'));
    expect(commands.length).toBeGreaterThanOrEqual(8);
  });

  it('⛔ and a Greek letter is among them, which is what was asked for', () => {
    expect(MATHS_CRIB.some((e) => e.latex.includes('\\alpha'))).toBe(true);
  });

  /**
   * ⛔ EVERY ONE RENDERS, through renderPost — parse, schema, render, sanitise. Not a
   * KaTeX unit call: the sanitiser has deleted correct output three times in this project's
   * history, and a crib full of examples the published page would strip is worse than none.
   */
  it.each(MATHS_CRIB.map((e) => [e.label, e.latex] as const))(
    '%s renders: %s',
    async (_label, latex) => {
      const { html } = await renderPost(doc(latex));

      // It reached the reader's html as real MathML, not as leftover text.
      expect(html).toContain('<math');
      expect(html).toContain('</math>');

      /**
       * ⛔ AND IT DID NOT FALL BACK TO LITERAL TEXT. KaTeX renders an unknown command as
       * an <mtext> of the raw source rather than throwing — which means a typo in this
       * crib would produce perfectly valid MathML saying `\alpah`, and every assertion
       * above would pass. This is the one that catches a mistyped example.
       */
      expect(html, `${latex} was not understood and came through as text`).not.toContain(
        `<mtext>${latex}</mtext>`,
      );
    },
  );

  /**
   * ⭐ THE CONTROL FOR THAT LAST ASSERTION. If an unknown command did NOT come through as
   * <mtext>, the check above would be vacuous — so this proves the fallback it looks for is
   * real, and proves the renderer does not throw on a typo either.
   */
  it('⛔ the control: an unknown command really does fall back to text', async () => {
    const { html } = await renderPost(doc('\\notarealcommand'));
    expect(html).toContain('<math');
    expect(html).toContain('<mtext>\\notarealcommand</mtext>');
  });
});

describe('the documented shortcuts changed with it', () => {
  const shortcutFor = (label: string) =>
    referenceEntries().find((e) => e.label === label)?.shortcut ?? '';

  /**
   * ⚠️ The shortcut itself teaches the pattern now. It was `$$x^2$$`, which is exactly the
   * formula that hides the existence of commands.
   */
  it('⛔ the inline shortcut shows a command, not just an exponent', () => {
    const shortcut = shortcutFor('Maths, inline');
    expect(shortcut, 'no inline maths shortcut documented').not.toBe('');
    expect(shortcut).toContain('\\');
  });

  it('⛔ and so does the block one', () => {
    expect(shortcutFor('Maths block')).toContain('\\');
  });
});
