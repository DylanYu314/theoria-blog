// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import katex from 'katex';
import { mathKatexOptions } from '../src/editor/extensions';
import { KATEX_OUTPUT, katexOptions, renderMath } from '../src/render/katex';

/**
 * ⭐ Issue #143. Typing `x^2` into the editor showed `x2x^2x2`, while "View as
 * published" showed it correctly — so the two renderers disagreed about the same
 * formula and the editor was the wrong one.
 *
 * ⛔ The cause was an option nobody set. `@tiptap/extension-mathematics` renders
 * KaTeX in a node view, and with no `katexOptions` it uses KaTeX's default
 * `output: 'htmlAndMathml'` — the MathML AND the HTML, one on top of the other.
 * That is invisible in most projects because `katex.css` hides one of them. This
 * project loads no KaTeX stylesheet anywhere, on purpose, so both showed.
 *
 * ⚠️ These tests render with the options the editor is ACTUALLY configured with,
 * rather than comparing two option objects. Comparing objects would pass against
 * a configuration that is internally consistent and still wrong.
 */

/** What a reader would see: the annotation carries the TeX source and no browser draws it. */
function visibleText(element: Element): string {
  const clone = element.cloneNode(true) as Element;
  clone.querySelectorAll('annotation').forEach((node) => node.remove());
  return clone.textContent ?? '';
}

function renderWith(latex: string, options: unknown): HTMLElement {
  const element = document.createElement('div');
  katex.render(latex, element, options as Parameters<typeof katex.render>[2]);
  return element;
}

describe('the editor renders a formula once', () => {
  it.each(['inlineMath', 'blockMath'] as const)('%s draws one representation', (name) => {
    const element = renderWith('x^2', mathKatexOptions(name));
    expect(element.querySelectorAll('math')).toHaveLength(1);
    expect(element.querySelectorAll('.katex-html')).toHaveLength(0);
  });

  /**
   * ⭐ The symptom itself, as a number. `x2` once, not `x2x2`.
   *
   * ⚠️ Deliberately `toBe` on the whole string: `toContain('x2')` is a substring
   * test and `'x2x2'` contains `'x2'`, so it would pass against the bug.
   */
  it.each(['inlineMath', 'blockMath'] as const)('%s draws x^2 exactly once', (name) => {
    expect(visibleText(renderWith('x^2', mathKatexOptions(name)))).toBe('x2');
  });

  /**
   * ⛔ THE CONTROL THAT MAKES THE THREE ABOVE MEAN ANYTHING. With KaTeX's default
   * options — which is what the editor had — the same assertions must fail. If
   * this ever stops showing the doubling, KaTeX's defaults have changed and the
   * tests above are no longer measuring what they claim to.
   */
  it('and KaTeX with no options draws it twice, which is the bug', () => {
    const element = renderWith('x^2', undefined);
    expect(element.querySelectorAll('.katex-html').length).toBeGreaterThan(0);
    expect(visibleText(element)).toBe('x2x2');
  });
});

describe('the editor and the publisher agree', () => {
  it.each([
    ['inlineMath', false],
    ['blockMath', true],
  ] as const)('%s uses the publisher’s own options object', (name, displayMode) => {
    expect(mathKatexOptions(name)).toEqual(katexOptions(displayMode));
  });

  /**
   * ⭐ The pair, which is the thing I actually care about: what I see while
   * writing and what gets stored are the same rendering.
   *
   * ⛔ Asserting either one alone is what let these drift apart for a day.
   */
  it.each(['x^2', '\\frac{a}{b}', '\\sum_{n=1}^{\\infty} \\frac{1}{n^2}'])(
    'render the same html for %s',
    (latex) => {
      const editor = renderWith(latex, mathKatexOptions('blockMath')).innerHTML;
      const published = renderMath(latex, true).html;
      // ⚠️ toBe, not toContain. A substring assertion would pass while the
      // editor drew one of the two representations the publisher drew.
      expect(editor).toBe(published);
    },
  );

  it('and both are MathML, which is what the public CSP depends on', () => {
    expect((mathKatexOptions('blockMath') as { output: string }).output).toBe(KATEX_OUTPUT);
  });
});
