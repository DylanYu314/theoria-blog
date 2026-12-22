// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderPost } from '../src/render/publish';
import { previewDocument, PREVIEW_WRAPPER_CLASSES } from '../src/editor/preview-document';
import {
  POST_STYLESHEET_FILE,
  POST_STYLESHEET_PATH,
  postStylesheetHref,
} from '../src/render/stylesheet';

/**
 * ⭐ Issue #141. "View as published" was rendered with none of the published
 * stylesheet, so the one screen whose entire job is showing me the published
 * page was showing me something else.
 *
 * ⛔ THE WHOLE CHAIN, not the part. The fixtures below are documents put through
 * `renderPost()` — the same function publishing uses — and the assertions read
 * the COMPUTED style of the result. Asserting that `ta-center` is in the class
 * list would have passed happily on the broken version: the class was always
 * there, and nothing defined it.
 *
 * ⚠️ jsdom does not fetch the <link>, so the stylesheet is injected as text from
 * the same file the <link> points at. That makes this a test of the cascade, and
 * `links exactly what the public layout links` below is the separate test of the
 * url. Neither alone is enough.
 *
 * ⚠️ `@vitest-environment jsdom` rather than importing jsdom directly: jsdom is
 * only here as vitest's own dependency, and a test reaching past the framework
 * into a transitive package breaks on an upgrade nobody connected to it.
 */

const css = readFileSync(POST_STYLESHEET_FILE, 'utf8');

/** A fresh document for each test, so nothing carries over between them. */
beforeEach(() => {
  document.documentElement.innerHTML = '<head></head><body></body>';
});

function load(html: string): Document {
  // ⛔ The <link> is swapped for the same file's TEXT because jsdom fetches no
  // subresources. Swapping it for a hand-written rule would test my typing.
  const [, head = '', body = ''] =
    html.match(/<head>([\s\S]*)<\/head><body>([\s\S]*)<\/body>/) ?? [];
  document.head.innerHTML = head.replace(/<link rel="stylesheet"[^>]*>/, `<style>${css}</style>`);
  document.body.innerHTML = body;
  return document;
}

async function preview(doc: unknown) {
  const rendered = await renderPost(doc);
  load(previewDocument(rendered.html, postStylesheetHref('a'.repeat(40))));
  return window;
}

const para = (text: string, textAlign?: string) => ({
  type: 'paragraph',
  ...(textAlign ? { attrs: { textAlign } } : {}),
  content: [{ type: 'text', text }],
});

describe('the preview applies the published stylesheet', () => {
  it('centres a centred paragraph', async () => {
    const window = await preview({ type: 'doc', content: [para('middle', 'center')] });
    const p = window.document.querySelector('p')!;
    expect(window.getComputedStyle(p).textAlign).toBe('center');
  });

  /**
   * ⛔ The other direction, and it is the half that makes the first one mean
   * something. A stylesheet that centred every paragraph would pass the test
   * above and be completely wrong.
   */
  it('leaves an unaligned paragraph alone', async () => {
    const window = await preview({ type: 'doc', content: [para('ordinary')] });
    const p = window.document.querySelector('p')!;
    expect(window.getComputedStyle(p).textAlign).not.toBe('center');
  });

  it('gives a callout its border', async () => {
    const window = await preview({
      type: 'doc',
      content: [{ type: 'callout', attrs: { kind: 'note' }, content: [para('careful')] }],
    });
    const aside = window.document.querySelector('aside')!;
    const style = window.getComputedStyle(aside);
    expect(style.borderLeftStyle).toBe('solid');
    expect(style.borderLeftWidth).not.toBe('');
    expect(style.borderLeftWidth).not.toBe('0px');
  });

  /**
   * ⚠️ A fixture that fails only the rule it is testing. The paragraph beside
   * the callout must NOT pick the border up, or a stylesheet with one
   * catastrophically broad selector would pass the test above.
   */
  it('does not give an ordinary paragraph a callout border', async () => {
    const window = await preview({
      type: 'doc',
      content: [{ type: 'callout', attrs: { kind: 'note' }, content: [para('careful')] }, para('plain')],
    });
    const plain = window.document.querySelector('article > div > p')!;
    expect(plain.textContent).toBe('plain');
    expect(window.getComputedStyle(plain).borderLeftStyle).not.toBe('solid');
  });

  it('gives a table cell its border', async () => {
    const window = await preview({
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                { type: 'tableCell', attrs: {}, content: [para('a')] },
                { type: 'tableCell', attrs: {}, content: [para('b')] },
              ],
            },
          ],
        },
      ],
    });
    const cell = window.document.querySelector('td')!;
    expect(window.getComputedStyle(cell).borderTopStyle).toBe('solid');
  });
});

describe('the preview names the same stylesheet the readers get', () => {
  it('links exactly what the public layout links', () => {
    const html = previewDocument('<p>x</p>', postStylesheetHref('b'.repeat(40)));
    document.head.innerHTML = html.match(/<head>([\s\S]*)<\/head>/)?.[1] ?? '';
    const link = document.querySelector('link[rel="stylesheet"]')!;
    // ⛔ The value the public layout would produce, from the same function -
    // not a string typed again here, which would agree with itself forever.
    expect(link.getAttribute('href')).toBe(postStylesheetHref('b'.repeat(40)));
    expect(link.getAttribute('href')).toContain(POST_STYLESHEET_PATH);
  });

  /**
   * ⛔ The wrapper elements are half of the fix. `post.css` scopes 18 rules to
   * `article.post`; the html alone, correctly linked, is still unstyled without
   * them — which is exactly the shape of the original bug.
   */
  it('wraps the body in the same elements the public post page uses', () => {
    const page = readFileSync('src/app/(public)/views/post.tsx', 'utf8');
    expect(page).toContain(`className="${PREVIEW_WRAPPER_CLASSES.article}"`);
    expect(page).toContain(`className="${PREVIEW_WRAPPER_CLASSES.body}"`);

    load(previewDocument('<p>x</p>', '/post.css'));
    expect(document.querySelector(`article.${PREVIEW_WRAPPER_CLASSES.article}`)).not.toBeNull();
    expect(document.querySelector(`div.${PREVIEW_WRAPPER_CLASSES.body}`)).not.toBeNull();
  });
});

describe('postStylesheetHref', () => {
  it('versions the url with the build sha', () => {
    expect(postStylesheetHref('abc')).toBe('/post.css?v=abc');
  });

  // ⛔ A build that cannot say what it is says so, rather than claiming a
  // version. The proxy reads this and withholds the long cache - see proxy.test.
  it.each([undefined, '', '   '])('says unknown for %o', (sha) => {
    expect(postStylesheetHref(sha)).toBe('/post.css?v=unknown');
  });
});

/**
 * ⭐ #233, amendment A5. The preview has to be able to show the DARK theme.
 *
 * ⛔ A5'S STATED CAUSE WAS WRONG AND I WROTE IT. The amendment blames `src/admin/css.ts`
 * having no `prefers-color-scheme` — but this document LINKS post.css, so it has had every
 * dark rule since #237 and the named ones before that. The real reason the preview only
 * ever showed one theme is that the iframe inherits the OPERATING SYSTEM's setting: on a
 * light machine you see light, and nothing offered a way to ask for dark.
 *
 * ⚠️ The conclusion survived and the mechanism did not, which is worth more than either:
 * no dark ADMIN_CSS is needed, and a dark admin chrome would have been a much larger
 * change built on a false premise. *Did I verify that, or reason it?*
 */
describe('#233 the preview can show either theme', () => {
  const body = '<p>Hello.</p>';

  it('⛔ light by default, so nothing about an existing preview changes', () => {
    expect(previewDocument(body, '/post.css?v=abc1234')).toContain('data-theme="light"');
  });

  it('⛔ and dark when asked', () => {
    expect(previewDocument(body, '/post.css?v=abc1234', '', 'dark')).toContain(
      'data-theme="dark"',
    );
  });

  /**
   * ⛔ BOTH DIRECTIONS on the same document. A template that hard-coded either value would
   * pass one of the two tests above, and `toContain` would not notice.
   */
  it('⛔ the two are different documents', () => {
    const light = previewDocument(body, '/post.css?v=abc1234', '', 'light');
    const dark = previewDocument(body, '/post.css?v=abc1234', '', 'dark');
    expect(light).not.toBe(dark);
    expect(light).not.toContain('data-theme="dark"');
    expect(dark).not.toContain('data-theme="light"');
  });

  /**
   * ⭐ The attribute must be on the ROOT element, not anywhere else. post.css's dark rules
   * are scoped to `:root[data-theme="dark"]`, so the same attribute on the body would be a
   * document that looks correct and styles nothing.
   */
  it('⛔ the attribute is on <html>, which is what the stylesheet selects', () => {
    const dark = previewDocument(body, '/post.css?v=abc1234', '', 'dark');
    expect(dark).toMatch(/<html[^>]*data-theme="dark"/);
  });

  /** ⚠️ And everything the preview already carried is still there. */
  it('still links the stylesheet and keeps the wrappers', () => {
    const dark = previewDocument(body, '/post.css?v=abc1234', '.tc-a3b7c1{color:#a3b7c1}', 'dark');
    expect(dark).toContain('<link rel="stylesheet" href="/post.css?v=abc1234">');
    expect(dark).toContain('class="post"');
    expect(dark).toContain('class="prose"');
    expect(dark).toContain('.tc-a3b7c1{color:#a3b7c1}');
    expect(dark).toContain(body);
  });
});
