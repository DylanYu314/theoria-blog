import { describe, expect, it } from 'vitest';
import { ALLOWED_ATTRIBUTES, NON_URI_ATTRIBUTES, sanitizeHtml } from '../src/render/sanitize';

/**
 * ⭐ THE CONTROL FOR A BUG THAT WAS ALREADY SHIPPING.
 *
 * `ALLOWED_URI_REGEXP` is deliberately strict, and DOMPurify applies it to the
 * VALUE of any attribute it does not already know to be URI-safe. So an
 * attribute could sit on ALLOWED_ATTRIBUTES and still be removed, silently,
 * because its value is not a URL:
 *
 *   lang="en"       stripped   ← allowlisted since Phase 1
 *   colspan="2"     stripped   ← added in #122, never once worked
 *   display="block" stripped   ← MathML display equations
 *
 * ⛔ The allowlist DECLARED them and the shipped HTML never had them. Nothing
 * noticed: a missing attribute is invisible - a table with merged cells just
 * renders wrong, and `lang` failing only shows up in a screen reader.
 *
 * Assert on the RESULT, not the declaration.
 */

/** An element each attribute legitimately belongs on, with a realistic value. */
const SAMPLES: Record<string, string> = {
  href: '<a href="https://example.com">x</a>',
  target: '<a href="https://example.com" target="_blank">x</a>',
  rel: '<a href="https://example.com" rel="noopener">x</a>',
  class: '<p class="lede">x</p>',
  id: '<h2 id="anchor">x</h2>',
  lang: '<p lang="en">x</p>',
  title: '<span title="a note">x</span>',
  'data-kind': '<aside data-kind="warning">x</aside>',
  'data-type': '<div data-type="detailsContent">x</div>',
  colspan: '<table><tr><td colspan="2">x</td></tr></table>',
  rowspan: '<table><tr><td rowspan="3">x</td></tr></table>',
  /**
   * ⭐ #112. Every one of these has a NON-URL value, which is what made
   * lang/colspan/display vanish — they were allowlisted and stripped for weeks.
   *
   * ⚠️ `srcset` is here too, and its sample uses the media host deliberately:
   * the sanitiser now removes any srcset with a foreign candidate, so a sample
   * pointing anywhere else would fail for the right reason and look like the
   * wrong one.
   */
  src: '<img src="https://img.yoursite.example/a.png">',
  srcset: '<img src="https://img.yoursite.example/a.png" srcset="https://img.yoursite.example/a-400.webp 400w">',
  alt: '<img src="https://img.yoursite.example/a.png" alt="a photograph">',
  sizes: '<img src="https://img.yoursite.example/a.png" sizes="100vw">',
  width: '<img src="https://img.yoursite.example/a.png" width="800">',
  height: '<img src="https://img.yoursite.example/a.png" height="600">',
  loading: '<img src="https://img.yoursite.example/a.png" loading="lazy">',
  decoding: '<img src="https://img.yoursite.example/a.png" decoding="async">',
  'data-size': '<figure data-size="full">x</figure>',
  'data-scale': '<figure data-scale="37">x</figure>',
  'data-blurhash': '<figure data-blurhash="L3Eye}y:">x</figure>',
  'data-video': '<figure data-video="dQw4w9WgXcQ">x</figure>',
  // ⛔ #274. In every published image and highlight, and on NO list until now.
  'data-align': '<figure data-align="center">x</figure>',
  'data-color': '<p><mark data-color="#fef08a">x</mark></p>',
  xmlns: '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi></math>',
  encoding: '<math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><annotation encoding="application/x-tex">x</annotation></semantics></math>',
  display: '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mi>x</mi></math>',
  mathvariant: '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi mathvariant="bold">x</mi></math>',
  displaystyle: '<math xmlns="http://www.w3.org/1998/Math/MathML"><mstyle displaystyle="true"><mi>x</mi></mstyle></math>',
  scriptlevel: '<math xmlns="http://www.w3.org/1998/Math/MathML"><mstyle scriptlevel="0"><mi>x</mi></mstyle></math>',
};

describe('every allowed attribute actually survives', () => {
  it('⛔ THE CONTROL — there is a sample for every allowed attribute', () => {
    // Forgetting to add one here is how the next attribute gets allowlisted and
    // silently stripped, which is the exact bug this file exists for.
    expect(Object.keys(SAMPLES).sort()).toEqual([...ALLOWED_ATTRIBUTES].sort());
  });

  for (const [attribute, html] of Object.entries(SAMPLES)) {
    it(`⛔ ${attribute}: still present after sanitising`, () => {
      const out = sanitizeHtml(html);
      expect(out, `${attribute} was stripped despite being allowlisted`).toContain(`${attribute}=`);
    });
  }
});

/**
 * ⛔ #274. THE OTHER DIRECTION, which is the one that was missing: an attribute NOT
 * on the list is removed. For months DOMPurify's ALLOW_DATA_ATTR kept every data-*
 * attribute, so every "survives" test above passed and the list decided nothing.
 */
describe('a data attribute nobody listed is removed', () => {
  it('data-anything is stripped, while a listed one beside it survives', () => {
    const out = sanitizeHtml('<figure data-anything="1" data-align="left">x</figure>');
    expect(out).not.toContain('data-anything');
    expect(out).toContain('data-align="left"');
  });

  it('every data-* on the list is also on the non-URL list, or its value would be checked as a url', () => {
    const data = ALLOWED_ATTRIBUTES.filter((a) => a.startsWith('data-'));
    expect(data.length).toBeGreaterThan(0);
    for (const attribute of data) expect(NON_URI_ATTRIBUTES as readonly string[]).toContain(attribute);
  });
});

describe('and the URL checking still works', () => {
  it('⛔ javascript: in href is still rejected', () => {
    // ⭐ The control for the fix. ADD_URI_SAFE_ATTR must not have turned off
    // URL validation for the one attribute that genuinely carries a URL.
    expect(sanitizeHtml('<a href="javascript:alert(1)">x</a>')).not.toContain('javascript');
  });

  it('⛔ data: in href is still rejected', () => {
    expect(sanitizeHtml('<a href="data:text/html,<script>">x</a>')).not.toContain('data:');
  });

  it('⚠️ href is NOT on the URI-safe list, deliberately', () => {
    expect(NON_URI_ATTRIBUTES).not.toContain('href');
  });

  it('a real URL still passes — the other direction', () => {
    expect(sanitizeHtml('<a href="https://example.com">x</a>')).toContain('https://example.com');
  });
});
