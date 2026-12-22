import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KATEX_OUTPUT, MATHML_TAGS, renderMath } from '../src/render/katex';
import { renderPost } from '../src/render/publish';
import { hasInlineStyle } from '../src/render/inline-style';
import { POST_STYLESHEET_FILE } from '../src/render/stylesheet';

/**
 * ⭐ Issue #123.
 *
 * ⛔ The list of MathML tags in the sanitiser cannot be kept correct by reading
 * the spec and hoping. Anything missing is removed WITH its contents, so a
 * formula using an element I forgot VANISHES - as <mark> did in #121 and <div>
 * in #122. This corpus is what keeps the list honest.
 */

/** ⚠️ Chosen to reach different MathML elements, not to look impressive. */
const CORPUS: [string, string][] = [
  ['superscript', 'x^2'],
  ['subscript', 'a_n'],
  ['both', 'x_i^2'],
  ['fraction', '\\frac{1}{2}'],
  ['square root', '\\sqrt{2}'],
  ['nth root', '\\sqrt[3]{x}'],
  ['sum with limits', '\\sum_{i=1}^{n} i'],
  ['integral', '\\int_0^1 x\\,dx'],
  ['greek and operators', '\\alpha + \\beta \\times \\gamma'],
  ['matrix', '\\begin{matrix} a & b \\\\ c & d \\end{matrix}'],
  ['over and under', '\\overline{x} \\underline{y}'],
  ['text inside maths', '\\text{words here}'],
  ['spacing', 'a \\quad b'],
];

const inlineMathDoc = (latex: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex } }] }],
});

const blockMathDoc = (latex: string) => ({
  type: 'doc',
  content: [{ type: 'blockMath', attrs: { latex } }],
});

describe('KaTeX renders to MathML, not HTML', () => {
  it('⛔ THE RULE — no inline style, on any formula in the corpus', () => {
    /**
     * ⚠️ Measured before choosing: on `x^2 + \frac{1}{2}`, output 'html' gives
     * 16 inline styles and 'mathml' gives 0. §2.7 fixes the public CSP at
     * `style-src 'self'`, so the HTML output was never an option - and its
     * styles are COMPUTED values, not a finite palette, so they cannot become
     * classes either.
     */
    expect(KATEX_OUTPUT).toBe('mathml');
    for (const [name, latex] of CORPUS) {
      const { html } = renderMath(latex, false);
      expect(hasInlineStyle(html), `${name} emitted an inline style`).toBe(false);
    }
  });

  it('⛔ THE CONTROL — the corpus actually produces MathML', () => {
    // Without this, "no inline styles" is true of an empty string, and of a
    // renderer that silently returned nothing for everything.
    expect(CORPUS.length).toBeGreaterThanOrEqual(10);
    for (const [name, latex] of CORPUS) {
      const { html, ok } = renderMath(latex, false);
      expect(ok, `${name} failed to render`).toBe(true);
      expect(html, `${name} produced no <math>`).toContain('<math');
    }
  });

  it('⚠️ and no KaTeX stylesheet or font is referenced', () => {
    // The whole reason MathML was chosen: a reader's browser must contact only
    // self. A CDN <link> here would make the privacy policy untrue before
    // guard 3 exists in Phase 3 to catch it.
    for (const [, latex] of CORPUS) {
      const { html } = renderMath(latex, false);
      expect(html).not.toMatch(/katex\.min\.css|cdn|https?:\/\/(?!www\.w3\.org)/);
    }
  });
});

describe('every formula survives the sanitiser', () => {
  for (const [name, latex] of CORPUS) {
    it(`⛔ ${name}: still there after publish`, async () => {
      const rendered = await renderPost(inlineMathDoc(latex));
      // ⭐ The <math> element itself, because DOMPurify drops an unlisted tag
      // together with everything inside it.
      expect(rendered.html, `${name} lost its <math>`).toContain('<math');
      expect(hasInlineStyle(rendered.html)).toBe(false);
    });
  }

  it('⛔ block maths survives too, and is marked as display', async () => {
    const rendered = await renderPost(blockMathDoc('\\sum_{i=1}^{n} i'));
    expect(rendered.html).toContain('<math');
    expect(rendered.html).toContain('display="block"');
  });

  it('⚠️ MATHML_TAGS is non-empty and contains the element everything needs', () => {
    // math itself: without it every formula is removed whole.
    expect(MATHML_TAGS).toContain('math');
    expect(MATHML_TAGS.length).toBeGreaterThanOrEqual(20);
  });
});

describe('a bad expression', () => {
  it('⛔ renders a visible error and STILL PUBLISHES', async () => {
    // §2.4 step 4: throwOnError false. A typo must not take down the whole
    // document, the same rule an unknown code language follows.
    const rendered = await renderPost({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: '\\frac{' } }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'the rest of the post' }] },
      ],
    });
    // ⭐ THE CONTROL: the rest of the document is still there. Without it,
    // "it published" would also pass for a renderer that dropped everything.
    expect(rendered.html).toContain('the rest of the post');
  });

  it('⛔ the error is marked with a CLASS the stylesheet defines', async () => {
    /**
     * ⚠️ KaTeX marks a bad expression with class="katex-error" AND
     * style="color:#cc0000". The publish pipeline strips the inline style -
     * correctly - which removed the only visual signal and left the broken
     * formula looking like ordinary prose. A silently lossy editor is exactly
     * what #69 is about, so the class has to carry the styling.
     */
    const rendered = await renderPost(inlineMathDoc('\\frac{'));
    expect(rendered.html).toContain('katex-error');
    expect(hasInlineStyle(rendered.html)).toBe(false);

    /**
     * ⛔ Not `css.toContain('.katex-error')`. That passed against a renamed
     * selector, because `.katex-errorX` CONTAINS `.katex-error` - and against
     * the explanatory comment above the rule, which mentions the class too.
     * Two ways to be right for the wrong reason in one assertion.
     *
     * So: strip comments, then require the selector to be followed by `{` or
     * `,` - i.e. an actual rule, not a mention of the name.
     */
    const css = readFileSync(POST_STYLESHEET_FILE, 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    expect(css, 'a broken formula would render as plain text').toMatch(
      /\.katex-error\s*[{,]/,
    );
  });

  it('⚠️ a very long expression is rejected at publish', async () => {
    // KaTeX is a parser; an adversarial expression is a way to spend CPU.
    await expect(renderPost(inlineMathDoc('x'.repeat(2001)))).rejects.toThrow();
  });

  it('⛔ and one just under the limit is accepted — the control', async () => {
    const rendered = await renderPost(inlineMathDoc('x'.repeat(1999)));
    expect(rendered.html).toContain('<math');
  });
});
