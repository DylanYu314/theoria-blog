import katex from 'katex';

/**
 * Maths, rendered once at publish (#123) — §2.4 step 4.
 *
 * ⛔ MathML, NOT KaTeX's HTML output. §2.7 fixes the public CSP at
 * `style-src 'self'`, and says that is "possible only because of publish-time
 * class conversion". KaTeX's HTML emits COMPUTED inline styles -
 * `height:0.8043em`, `margin-right:0.0556em` - which are not a finite palette,
 * so `inlineStyleToClass()` has nothing to map them to and the sanitiser strips
 * them. The maths would render MISALIGNED rather than failing loudly, which is
 * the worst of both.
 *
 * Measured on `x^2 + \frac{1}{2}`:
 *
 *   output: 'html'           1756 chars, 16 inline styles
 *   output: 'htmlAndMathml'  2031 chars, 16 inline styles
 *   output: 'mathml'          268 chars,  0 inline styles
 *
 * ⭐ MathML also needs no KaTeX stylesheet and no KaTeX fonts, so a reader's
 * browser makes zero third-party requests - the privacy claim holds by
 * construction rather than by guard 3 catching it later.
 *
 * ⚠️ The trade, written down: MathML Core rendering is less finely tuned than
 * KaTeX's own layout, and a genuinely old browser renders it plainly.
 */
export const KATEX_OUTPUT = 'mathml' as const;

export interface MathResult {
  html: string;
  ok: boolean;
}

/**
 * ⭐ ONE set of KaTeX options, for BOTH the publisher and the editor (#143).
 *
 * ⛔ The editor renders maths too. `@tiptap/extension-mathematics` has a node
 * view that calls `katex.render()` in the browser, and it was given no options
 * at all - so it fell back to KaTeX's default `output: 'htmlAndMathml'`, which
 * emits the MathML AND the HTML together. That is normally invisible because
 * `katex.css` hides one of them, and this project loads no KaTeX stylesheet
 * anywhere. Both rendered. `x^2` showed as `x2x^2x2`.
 *
 * ⚠️ So the two renderers disagreed about the same formula, and the editor was
 * the wrong one. Two option objects would disagree again the first time one
 * changed; there is one, here, and a test asserts the editor is configured with
 * it rather than with a copy that happens to match today.
 */
export function katexOptions(displayMode: boolean) {
  return {
    output: KATEX_OUTPUT,
    displayMode,
    /**
     * ⛔ Per §2.4 step 4, and the same rule Shiki follows: a typo in one
     * expression renders a visible error INSIDE the post rather than refusing to
     * publish the whole document.
     */
    throwOnError: false,
    /**
     * ⚠️ Without this a ParseError is still THROWN for some inputs despite
     * throwOnError:false - the option only covers the errors KaTeX chooses to
     * render. The try/catch in renderMath() is the part that actually holds.
     */
    strict: false as const,
  };
}

/** The publish-time half. The editor's half is `editorMathExtensions`. */
export function renderMath(latex: string, displayMode: boolean): MathResult {
  try {
    const html = katex.renderToString(latex, katexOptions(displayMode));
    return { html, ok: true };
  } catch (error) {
    // Visible, and attributable. A silently empty formula reads as a rendering
    // bug in the blog rather than a typo in the post.
    const message = error instanceof Error ? error.message : String(error);
    return {
      html: `<span class="math-error" title="${escapeAttribute(message)}">${escapeText(latex)}</span>`,
      ok: false,
    };
  }
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttribute(text: string): string {
  return escapeText(text).replace(/"/g, '&quot;');
}

/**
 * ⛔ The MathML element names the sanitiser must allow.
 *
 * ⚠️ DOMPurify is given an explicit ALLOWED_TAGS list, so anything absent here
 * is removed WITH its contents - the formula would vanish, exactly as <mark>
 * and <div> did in #121 and #122. `tests/render-katex.test.ts` renders a corpus
 * of formulas and asserts nothing is lost, which is what actually keeps this
 * list correct.
 */
export const MATHML_TAGS = [
  'math',
  'semantics',
  'annotation',
  'mrow',
  'mi',
  'mn',
  'mo',
  'ms',
  'mtext',
  'mspace',
  'msup',
  'msub',
  'msubsup',
  'mfrac',
  'msqrt',
  'mroot',
  'munder',
  'mover',
  'munderover',
  'mtable',
  'mtr',
  'mtd',
  'mpadded',
  'mphantom',
  'menclose',
  'mstyle',
  'merror',
  'mmultiscripts',
  'mprescripts',
  'none',
] as const;
