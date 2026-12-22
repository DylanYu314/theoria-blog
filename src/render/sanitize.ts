import DOMPurify from 'isomorphic-dompurify';
import { MATHML_TAGS } from './katex';
import { isMediaUrl } from '@/media/host';

/**
 * ⭐ Belt and braces BEHIND the schema, never instead of it.
 *
 * The real rejection happens earlier: `Node.fromJSON` throws on an unknown node
 * or mark and `check()` throws on an impossible structure, so nothing unexpected
 * should reach here at all. This layer exists because "should" is doing work in
 * that sentence, and because a future extension could render an attribute
 * nobody thought about.
 *
 * ⛔ An explicit allowlist, never a denylist. A denylist is a list of the
 * attacks I have heard of.
 */

export const ALLOWED_TAGS = [
  // ⛔ '#text' is REQUIRED and is not obvious. Passing a custom ALLOWED_TAGS
  // list without it strips every text node in the document: the tags survive,
  // the words do not, and the output is a perfectly well-formed empty page.
  // Caught by the benign-post control, which is the entire reason that test
  // exists - every hostile fixture still passed.
  '#text',
  'p', 'br', 'hr',
  'h2', 'h3', 'h4',
  'strong', 'em', 's', 'u', 'code', 'pre',
  'ul', 'ol', 'li',
  'blockquote',
  'a',
  'span',
  /**
   * ⛔ #121. Highlight renders as <mark>, and without this entry DOMPurify
   * removed it - AND its text, because KEEP_CONTENT is false. Applying a
   * highlight in the editor made the words VANISH from the published page.
   *
   * ⚠️ Every unit test passed: inlineStyleToClass was tested on a hand-written
   * <mark> string and mapped it correctly. The real pipeline strips the element
   * before that function ever sees it. Found by reading the published page.
   *
   * ⭐ tests/publish-marks-survive.test.ts now round-trips every mark in the
   * schema through the whole pipeline, so the next extension cannot repeat it.
   */
  'mark',
  /**
   * ⭐ #122. Callouts, <details> and tables. Every one of these was stripped
   * WITH its contents before being listed here - the node-survival test failed
   * on all three before this line existed, which is the red→green I wanted
   * rather than finding out on a published page the way #121 did.
   *
   * ⚠️ All inert: none can execute script, load a resource, or submit anything.
   * <details>/<summary> is a native disclosure widget and works with JavaScript
   * off, which is why it is preferred over a scripted accordion.
   */
  'aside',
  /**
   * ⭐ #112. Images render as <figure><img><figcaption>. All three are needed:
   * without <figure> the caption floats free of its picture, and without
   * <figcaption> the caption is stripped WITH its text, exactly as <mark> was
   * in #121.
   *
   * ⚠️ <img> is the only element here that loads a resource, and it is safe only
   * because publish.ts refuses any src not on the media host — by rejection,
   * before this layer is reached.
   */
  'figure', 'figcaption', 'img',
  'details', 'summary',
  /**
   * ⛔ <div> is here for ONE reason: Tiptap's DetailsContent renders
   * `['div', { 'data-type': 'detailsContent' }, 0]`, and without it the
   * disclosure body was stripped with its text - the summary survived and the
   * content vanished. A third tag I would have missed; the node-survival test
   * found it, as it found <mark> in #121.
   *
   * ⚠️ It is a real widening of the allowlist and I am taking it deliberately.
   * A <div> is inert - it cannot execute, load or submit anything - and the
   * schema in fromJSON already rejects any node this renderer did not produce,
   * so this allowlist is the second line, not the first.
   */
  'div',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'colgroup', 'col',
  /**
   * ⭐ #123. MathML, from KaTeX's `output: 'mathml'`.
   *
   * ⚠️ Anything missing from this list is removed WITH its contents, so a
   * formula using an element I forgot would VANISH - exactly as <mark> did in
   * #121 and <div> in #122. tests/render-katex.test.ts renders a corpus of
   * formulas and asserts nothing is lost, which is what keeps the list honest;
   * reading the MathML spec and hoping is what does not.
   *
   * ⛔ All presentation elements. None can execute, load or submit anything.
   */
  ...MATHML_TAGS,
] as const;

/**
 * ⛔ `style` is deliberately ABSENT, and that absence is load-bearing.
 *
 * Shiki emits `style="color:var(--shiki-token-keyword)"` on every token even in
 * CSS-variables mode - variables instead of hex, but still an inline style, and
 * still enough to force 'unsafe-inline' into the public CSP's style-src.
 * inlineStyleToClass() converts those to classes first; this allowlist is what
 * makes a miss fail CLOSED - the token loses its colour, visibly, rather than
 * quietly reintroducing the thing the whole publish-time render exists to avoid.
 */
export const ALLOWED_ATTRIBUTES = [
  'href', 'target', 'rel',
  'class',
  'id',
  'lang',
  /**
   * ⭐ #122. `data-kind` is how a callout round-trips: the class is what the
   * stylesheet reads, the data attribute is what parseHTML reads back when I
   * edit the post again. Parsing the class list instead would break the moment
   * anything else added a class.
   *
   * ⚠️ colspan/rowspan are structural table attributes. `colwidth` is
   * deliberately NOT here - Tiptap's resizable tables write pixel widths, which
   * is why `resizable: false` is set in extensions.ts. Allowing it would let a
   * layout value back in through an attribute instead of a style.
   */
  'data-kind',
  /** ⚠️ Tiptap marks its own wrappers with this; without it the attribute is
   *  dropped, which is harmless, but keeping it lets an edit round-trip. */
  'data-type',
  'colspan', 'rowspan',
  /**
   * ⭐ #112. `src` and `srcset` are real URLs and MUST keep being checked
   * against ALLOWED_URI_REGEXP — they are deliberately NOT in the
   * non-URI list below.
   */
  'src', 'srcset',
  'alt', 'sizes', 'width', 'height', 'loading', 'decoding', 'data-size', 'data-scale', 'data-blurhash',
  /**
   * ⭐ #123. MathML's own attributes. `xmlns` is on every <math> element and
   * without it the browser does not treat the subtree as MathML at all -
   * it renders as run-together text, with no error.
   */
  'xmlns', 'encoding', 'display', 'mathvariant', 'displaystyle', 'scriptlevel',
  'title',
  /** ⭐ #245. The YouTube facade's video id, which the player script reads. */
  'data-video',
  /**
   * ⛔ #274. These two were ON NO LIST and in every published page: DOMPurify's
   * default ALLOW_DATA_ATTR kept them, as it kept every data-* attribute. With that
   * default off (below), this list is the rule — and leaving them off it would have
   * stripped them from every image and every highlight.
   */
  'data-align',
  'data-color',
] as const;

/**
 * ⛔ ATTRIBUTES THAT ARE NOT URLs, AND MUST NOT BE VALIDATED AS ONE.
 *
 * ⚠️ This exists because of a bug I found in #123 and it was already shipping.
 * `ALLOWED_URI_REGEXP` is deliberately strict - `^(?:https?:|mailto:|[/#])` -
 * and DOMPurify applies it to the VALUE of any attribute it does not already
 * know to be URI-safe. So an attribute could be on ALLOWED_ATTRIBUTES above and
 * still be removed, silently, because its value is not a URL:
 *
 *   lang="en"        stripped   ← on the allowlist since Phase 1
 *   colspan="2"      stripped   ← added in #122, never worked
 *   display="block"  stripped   ← MathML's display equations
 *   xmlns="http://…" KEPT       ← only because it happens to look like a URL
 *
 * ⭐ The allowlist DECLARED them and the shipped HTML never had them. Nothing
 * noticed, because a missing attribute is invisible: a table with merged cells
 * just renders wrong, and `lang` failing only shows up in a screen reader.
 *
 * `tests/sanitize-attributes.test.ts` now asserts every entry above actually
 * survives, which is the control that would have caught it.
 */
export const NON_URI_ATTRIBUTES = [
  'class', 'id', 'lang', 'title',
  'data-kind', 'data-type',
  'colspan', 'rowspan',
  /**
   * ⛔ #112. `src` is ABSENT here on purpose — it is a real URL and must keep
   * being checked against ALLOWED_URI_REGEXP.
   *
   * ⚠️ `srcset` is here, but NOT for the reason I first wrote. I claimed the URI
   * regexp rejected it because the value carries commas and widths. It does not
   * — measured: with the regexp and nothing else, `srcset` survives and `sizes`
   * is the one dropped. What was actually removing srcset was our own
   * `FORBID_ATTR`, three lines further down, which overrides ALLOWED_ATTR.
   *
   * ⚠️ And a near-miss worth recording: `'colspan', 'rowspan',` appears in BOTH
   * this list and ALLOWED_ATTRIBUTES, so a replace-all briefly put `src` in
   * here too — disabling the URL check on the one attribute that loads a
   * resource. The `javascript:` test is what would have caught it.
   */
  'srcset',
  'alt', 'sizes', 'width', 'height', 'loading', 'decoding', 'data-size', 'data-scale', 'data-blurhash',
  'xmlns', 'encoding', 'display', 'mathvariant', 'displaystyle', 'scriptlevel',
  'data-video', 'data-align', 'data-color',
] as const;

/**
 * ⛔ Forced onto every external anchor regardless of what the document said.
 * `noopener` stops the opened page reaching back through window.opener.
 */
export const EXTERNAL_LINK_REL = 'noopener noreferrer nofollow ugc';

export function isExternalHref(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

/**
 * Every candidate in a `srcset` is on the media host.
 *
 * ⚠️ A candidate is `url 400w` or `url 2x` or just `url`, comma-separated. The
 * URL is the first whitespace-run-delimited token — parsing it any other way is
 * how `evil.com/x.png 400w` gets through.
 */
export function everyCandidateIsMedia(srcset: string): boolean {
  const candidates = srcset.split(',').map((c) => c.trim()).filter(Boolean);
  // ⛔ An empty srcset is not "all candidates fine", it is a malformed value.
  if (candidates.length === 0) return false;
  return candidates.every((candidate) => isMediaUrl(candidate.split(/\s+/)[0] ?? ''));
}

export function sanitizeHtml(html: string): string {
  // ⚠️ The hook is registered per call and removed after. A hook left attached
  // to the shared DOMPurify instance would apply to every later call in the
  // process, including ones that must not have it.
  const hook = (node: Element) => {
    /**
     * ⛔ #112. Every srcset candidate must be on the media host, checked HERE
     * rather than assumed from upstream. One foreign candidate and the whole
     * attribute goes — a partially-trusted srcset is a third-party request the
     * browser may well pick.
     */
    if (node.tagName === 'IMG') {
      const srcset = node.getAttribute('srcset');
      if (srcset !== null && !everyCandidateIsMedia(srcset)) node.removeAttribute('srcset');
    }
    if (node.tagName !== 'A') return;
    const href = node.getAttribute('href') ?? '';
    if (isExternalHref(href)) {
      node.setAttribute('rel', EXTERNAL_LINK_REL);
      node.setAttribute('target', '_blank');
    } else {
      // An internal link opening a new tab is a bug, not a policy.
      node.removeAttribute('target');
      node.removeAttribute('rel');
    }
  };

  DOMPurify.addHook('afterSanitizeAttributes', hook as never);
  try {
    return DOMPurify.sanitize(html, {
      ALLOWED_TAGS: [...ALLOWED_TAGS],
      ALLOWED_ATTR: [...ALLOWED_ATTRIBUTES],
      // ⛔ No data: URIs anywhere. They are how an "image" becomes a script.
      ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|[/#])/i,
      // ⛔ Tells DOMPurify these carry values, not URLs, so the regexp above
      // does not silently delete them. href/target/rel are NOT here: href is a
      // real URL and must keep being checked against it.
      ADD_URI_SAFE_ATTR: [...NON_URI_ATTRIBUTES],
      FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form'],
      /**
       * ⛔ `srcset` WAS on this list, and it was right to be until #112.
       *
       * An author-supplied srcset loads whatever URLs it names, which is a
       * third-party request in a reader's browser — the thing the privacy
       * policy will claim does not happen. Nothing needed it, so forbidding it
       * outright was correct.
       *
       * ⭐ It comes off the list because images now need it, and it is replaced
       * by something stronger: the hook above CHECKS every candidate against
       * the media host and removes the attribute if any of them is foreign.
       * A denylist entry is replaced by an enforced rule, not by trust.
       *
       * ⚠️ Not by trusting publish.ts either. That layer already refuses a
       * foreign `src`, and this file's opening comment is explicit that it is
       * belt and braces BEHIND the schema, never instead of it.
       */
      FORBID_ATTR: ['style', 'formaction', 'form'],
      /**
       * ⛔ #274. OFF, so the lists above are the rule. DOMPurify's default keeps
       * EVERY data-* attribute, listed or not — measured with `data-anything` — so for
       * months the data-* entries above decided nothing, while their comments said
       * an attribute missing from them was dropped. Now it is.
       */
      ALLOW_DATA_ATTR: false,
      KEEP_CONTENT: false,
    });
  } finally {
    DOMPurify.removeHook('afterSanitizeAttributes');
  }
}
