import { describe, expect, it } from 'vitest';
import { renderPost } from '../src/render/publish';
import { hasInlineStyle } from '../src/render/inline-style';
import { markNames, nodeNames } from '../src/editor/extensions';
import { HIGHLIGHT_COLOURS, TEXT_COLOURS } from '../src/editor/styling';

/**
 * ⭐ THE CONTROL THAT WOULD HAVE CAUGHT #121'S REAL BUG.
 *
 * Highlight renders as <mark>, which was not in the sanitiser's ALLOWED_TAGS.
 * With KEEP_CONTENT: false, DOMPurify removed the element AND its text: applying
 * a highlight made the words VANISH from the published page.
 *
 * ⛔ Every unit test passed. inlineStyleToClass was tested against a
 * hand-written <mark> string and mapped it perfectly - the real pipeline strips
 * the element long before that function sees it. Testing the part in isolation
 * proved the part, not the pipeline.
 *
 * So this file does the only thing that catches that class of bug: put every
 * mark the schema can produce through the WHOLE renderer, and assert the words
 * come out the other side.
 */

const WORDS: Record<string, string> = {
  bold: 'boldword',
  italic: 'italicword',
  strike: 'strikeword',
  underline: 'underlineword',
  code: 'codeword',
  link: 'linkword',
  highlight: 'highlightword',
  textStyle: 'textstyleword',
};

const ATTRS: Record<string, Record<string, unknown>> = {
  link: { href: 'https://example.com' },
  highlight: { color: HIGHLIGHT_COLOURS[0] },
  textStyle: { color: TEXT_COLOURS[0], fontSize: '1.25rem' },
};

function docWithMark(mark: string, text: string) {
  return {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', marks: [{ type: mark, attrs: ATTRS[mark] ?? {} }], text }],
      },
    ],
  };
}

describe('every mark survives the full pipeline', () => {
  it('⛔ THE CONTROL — the fixture covers every mark in the schema', () => {
    // Without this, adding a mark and forgetting to list it here would leave it
    // untested while the suite stayed green - which is exactly how <mark> got
    // through.
    expect(Object.keys(WORDS).sort()).toEqual(markNames());
  });

  for (const mark of Object.keys(WORDS)) {
    it(`⛔ ${mark}: the words are still there after publish`, async () => {
      const word = WORDS[mark]!;
      const rendered = await renderPost(docWithMark(mark, word));

      // ⭐ The text, first and loudest. A mark whose element is stripped takes
      // its content with it when KEEP_CONTENT is false.
      expect(rendered.html, `${mark} lost its text`).toContain(word);

      // And the published HTML still carries no inline style.
      expect(hasInlineStyle(rendered.html), `${mark} left an inline style`).toBe(false);

      // The plain text extraction must see it too, or search and the word
      // count silently disagree with the page.
      expect(rendered.plainText).toContain(word);
    });
  }

  it('⭐ highlight specifically renders a <mark> carrying its class', async () => {
    const rendered = await renderPost(docWithMark('highlight', 'highlightword'));
    expect(rendered.html).toContain('<mark');
    expect(rendered.html).toContain('hl-');
  });

  it('⚠️ and a mark NOT in the schema is still rejected', async () => {
    // The control for the control: this file must not become a reason to allow
    // anything through. fromJSON throws on an unknown mark.
    await expect(renderPost(docWithMark('blink', 'x'))).rejects.toThrow();
  });
});

// ---------------------------------------------------------------------------
// ⭐ #122 — the same control, for NODES
// ---------------------------------------------------------------------------

/**
 * ⛔ #121's bug was a MARK whose element the sanitiser stripped. Nodes have the
 * identical failure and more of it: tables, callouts and <details> are five new
 * tags, and DOMPurify removes anything not on the allowlist along with its
 * contents, because KEEP_CONTENT is false.
 *
 * So every node that can hold text gets a word put inside it, and the word has
 * to come out the other side.
 */

/** A minimal valid document for each node, keyed by schema name. */
const NODE_DOCS: Record<string, { word: string; content: unknown; notProse?: string } | null> = {
  // Structural - they cannot hold text directly.
  doc: null,
  text: null,
  hardBreak: null,
  horizontalRule: null,
  listItem: null,
  tableRow: null,
  detailsContent: null,

  paragraph: { word: 'paragraphword', content: { type: 'paragraph', content: [t('paragraphword')] } },
  heading: {
    word: 'headingword',
    content: { type: 'heading', attrs: { level: 2 }, content: [t('headingword')] },
  },
  blockquote: {
    word: 'quoteword',
    content: { type: 'blockquote', content: [{ type: 'paragraph', content: [t('quoteword')] }] },
  },
  codeBlock: { word: 'codeblockword', content: { type: 'codeBlock', content: [t('codeblockword')] } },
  bulletList: {
    word: 'bulletword',
    content: {
      type: 'bulletList',
      content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [t('bulletword')] }] }],
    },
  },
  orderedList: {
    word: 'orderedword',
    content: {
      type: 'orderedList',
      content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [t('orderedword')] }] }],
    },
  },
  /**
   * ⭐ #112. An image carries no text node of its own — but its CAPTION is
   * author text on a public page, so the word to look for lives there. That
   * makes this fixture cover the thing most likely to be silently dropped:
   * <figcaption> is exactly the shape <mark> was in #121, and would vanish WITH
   * its text if the tag were not allowlisted.
   *
   * ⚠️ The src must be on the media host or publish rejects the document, so
   * this fixture doubles as proof that the happy path still publishes.
   */
  blogImage: {
    word: 'captionword',
    content: {
      type: 'blogImage',
      attrs: {
        src: 'https://img.yoursite.example/posts/2026/09/01ABCDEFGHJKMNPQRSTVWXYZ01.png',
        alt: 'alt text',
        caption: 'captionword',
        width: 800,
        height: 600,
        blurhash: 'L3Eye}y:',
        size: 'full',
      },
    },
  },
  /**
   * ⭐ #245. With nothing fetched (this test has no network) an embed is a plain
   * link, and its url is the text a reader sees — so the word lives in the url.
   */
  linkEmbed: {
    word: 'embedword',
    content: { type: 'linkEmbed', attrs: { url: 'https://example.org/embedword' } },
    // ⚠️ On the page, but NOT in plainText: a url is not prose, and counting it as
    // words or indexing it for search would make both disagree with what I wrote.
    notProse: 'a url is not words',
  },
  callout: {
    word: 'calloutword',
    content: {
      type: 'callout',
      attrs: { kind: 'warning' },
      content: [{ type: 'paragraph', content: [t('calloutword')] }],
    },
  },
  details: {
    word: 'detailsword',
    content: {
      type: 'details',
      content: [
        { type: 'detailsSummary', content: [t('summaryword')] },
        { type: 'detailsContent', content: [{ type: 'paragraph', content: [t('detailsword')] }] },
      ],
    },
  },
  detailsSummary: { word: 'summaryword', content: null },
  /**
   * ⭐ #123. Maths carries no text node - the latex lives in an attribute - so
   * the word to look for is the RENDERED output's <math> element rather than a
   * word. Covered properly by tests/render-katex.test.ts, which runs a whole
   * corpus of formulas through the pipeline.
   */
  inlineMath: null,
  blockMath: null,
  table: {
    word: 'tableword',
    content: {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableHeader',
              content: [{ type: 'paragraph', content: [t('headerword')] }],
            },
          ],
        },
        {
          type: 'tableRow',
          content: [
            { type: 'tableCell', content: [{ type: 'paragraph', content: [t('tableword')] }] },
          ],
        },
      ],
    },
  },
  tableHeader: { word: 'headerword', content: null },
  tableCell: { word: 'tableword', content: null },
};

function t(text: string) {
  return { type: 'text', text };
}

describe('every node survives the full pipeline', () => {
  it('⛔ THE CONTROL — the fixture accounts for every node in the schema', () => {
    // Forgetting to list one is exactly how <mark> got through in #121.
    expect(Object.keys(NODE_DOCS).sort()).toEqual(nodeNames());
  });

  const testable = Object.entries(NODE_DOCS).filter(
    (entry): entry is [string, { word: string; content: unknown; notProse?: string }] =>
      entry[1] !== null && entry[1].content !== null,
  );

  it('⛔ and there are enough of them to be checking anything', () => {
    expect(testable.length).toBeGreaterThanOrEqual(9);
  });

  for (const [name, spec] of testable) {
    it(`⛔ ${name}: the words are still there after publish`, async () => {
      const rendered = await renderPost({ type: 'doc', content: [spec.content] });
      expect(rendered.html, `${name} lost its text`).toContain(spec.word);
      if (spec.notProse) expect(rendered.plainText, `${name} is not prose`).not.toContain(spec.word);
      else expect(rendered.plainText, `${name} missing from plainText`).toContain(spec.word);
      expect(hasInlineStyle(rendered.html), `${name} left an inline style`).toBe(false);
    });
  }

  it('⭐ a callout keeps its kind, so the stylesheet can colour it', async () => {
    const rendered = await renderPost({
      type: 'doc',
      content: [NODE_DOCS.callout!.content],
    });
    expect(rendered.html).toContain('callout-warning');
  });

  it('⭐ details renders <details>/<summary>, so it works with JavaScript off', async () => {
    const rendered = await renderPost({ type: 'doc', content: [NODE_DOCS.details!.content] });
    expect(rendered.html).toContain('<details');
    expect(rendered.html).toContain('<summary');
    expect(rendered.html).toContain('summaryword');
  });

  it('⭐ a table keeps its cells', async () => {
    const rendered = await renderPost({ type: 'doc', content: [NODE_DOCS.table!.content] });
    expect(rendered.html).toContain('<table');
    expect(rendered.html).toContain('headerword');
    expect(rendered.html).toContain('tableword');
  });
});
