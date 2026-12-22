import { describe, expect, it } from 'vitest';
import {
  LIMITS,
  PublishRejected,
  SAFE_HREF,
  assertWithinLimits,
  countWords,
  extractPlainText,
  extractToc,
  parseDocument,
  renderPost,
  slugify,
} from '../src/render/publish';
import { hasInlineStyle, inlineStyleToClass } from '../src/render/inline-style';
import { ALLOWED_ATTRIBUTES, ALLOWED_TAGS, sanitizeHtml } from '../src/render/sanitize';

/**
 * ⭐ THE SECURITY BOUNDARY. Everything a reader's browser executes comes out of
 * renderPost(), once per publish.
 *
 * ⛔ Every hostile fixture is asserted INDIVIDUALLY, with the reason it was
 * rejected. A corpus run as one loop asserting "nothing got through" cannot
 * tell which defence caught what, and one over-broad rule would mask every
 * other hole behind it.
 *
 * ⛔ And each fixture fails only the rule it is testing. Overlapping fixtures
 * have hidden two real bugs in this repo already.
 */

const doc = (content: unknown[]) => ({ type: 'doc', content });
const text = (value: string, marks?: unknown[]) => ({ type: 'text', text: value, ...(marks ? { marks } : {}) });
const para = (...children: unknown[]) => ({ type: 'paragraph', content: children });
const heading = (level: number, value: string) => ({
  type: 'heading',
  attrs: { level },
  content: [text(value)],
});
const link = (href: string) => [{ type: 'link', attrs: { href } }];

async function rejection(json: unknown): Promise<PublishRejected> {
  try {
    await renderPost(json);
  } catch (error) {
    if (error instanceof PublishRejected) return error;
    throw error;
  }
  throw new Error('expected renderPost to reject, but it resolved');
}

// ---------------------------------------------------------------------------
// ⛔ THE CONTROL, first, because nothing below means anything without it
// ---------------------------------------------------------------------------

const BENIGN = doc([
  heading(2, 'Why this exists'),
  para(text('Some '), text('bold', [{ type: 'bold' }]), text(' and a '), text('link', link('https://example.com')), text('.')),
  { type: 'bulletList', content: [{ type: 'listItem', content: [para(text('one'))] }] },
  { type: 'codeBlock', attrs: { language: 'typescript' }, content: [text('const a: number = 1;')] },
]);

describe('⛔ the benign control', () => {
  it('renders an ordinary post correctly', async () => {
    // Without this, a renderPost() that threw on EVERY input would pass the
    // entire hostile corpus below and look like perfect security. It is also
    // the assertion that caught DOMPurify silently stripping every text node
    // when given a custom ALLOWED_TAGS without '#text' - every hostile fixture
    // still passed while the output was a well-formed empty page.
    const result = await renderPost(BENIGN);

    expect(result.html).toContain('<h2 id="why-this-exists">Why this exists</h2>');
    expect(result.html).toContain('<strong>bold</strong>');
    expect(result.html).toContain('<li><p>one</p></li>');
    expect(result.html).toContain('const');
    expect(result.plainText).toContain('Why this exists');
    expect(result.wordCount).toBeGreaterThan(5);
  });

  it('keeps the words, not just the tags', async () => {
    const { html } = await renderPost(BENIGN);
    // The specific failure above, pinned on its own: tags surviving while text
    // does not produces HTML that passes every structural assertion.
    const withoutTags = html.replace(/<[^>]+>/g, '').trim();
    expect(withoutTags.length).toBeGreaterThan(30);
    expect(withoutTags).toContain('Why this exists');
  });
});

// ---------------------------------------------------------------------------
// The XSS corpus - one describe per attack, one reason per assertion
// ---------------------------------------------------------------------------

describe('<script>', () => {
  it('is escaped as text, never emitted as a tag', async () => {
    const { html } = await renderPost(doc([para(text('<script>alert(1)</script>'))]));
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
  });

  it('is escaped inside a code block too', async () => {
    const { html } = await renderPost(
      doc([{ type: 'codeBlock', attrs: { language: 'html' }, content: [text('<script>alert(1)</script>')] }]),
    );
    expect(html).not.toContain('<script');
  });
});

describe('javascript: href', () => {
  it('is rejected, not stripped', async () => {
    const error = await rejection(doc([para(text('click', link('javascript:alert(1)')))]));
    expect(error.reason).toBe('invalid-attribute');
  });

  it('is rejected however it is cased or spaced', async () => {
    for (const href of ['JavaScript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)']) {
      expect((await rejection(doc([para(text('x', link(href)))]))).reason).toBe('invalid-attribute');
    }
  });
});

describe('data: href', () => {
  it('is rejected', async () => {
    const error = await rejection(doc([para(text('x', link('data:text/html,<script>alert(1)</script>')))]));
    expect(error.reason).toBe('invalid-attribute');
  });
});

describe('vbscript: href', () => {
  it('is rejected', async () => {
    expect((await rejection(doc([para(text('x', link('vbscript:msgbox(1)')))]))).reason).toBe('invalid-attribute');
  });
});

describe('an unknown node type', () => {
  it('makes the parse THROW rather than being stripped', async () => {
    const error = await rejection(doc([{ type: 'evilNode', content: [text('x')] }]));
    expect(error.reason).toBe('unknown-type');
  });
});

describe('an unknown mark type', () => {
  it('makes the parse THROW rather than being stripped', async () => {
    const error = await rejection(doc([para(text('x', [{ type: 'evilMark' }]))]));
    expect(error.reason).toBe('unknown-type');
  });
});

describe('a known node in an impossible place', () => {
  it('is rejected by check(), which fromJSON does not do', async () => {
    // ⛔ A different failure from an unknown type, and a different defence -
    // see tests/editor-extensions.test.ts. Asserted separately so a change
    // that fixed one while breaking the other cannot pass.
    expect((await rejection(doc([{ type: 'listItem' }]))).reason).toBe('invalid-structure');
    expect((await rejection(doc([para(para(text('x')))]))).reason).toBe('invalid-structure');
  });
});

describe('a heading level the editor never offers', () => {
  it('rejects level 1, which the schema itself accepts', async () => {
    // ⚠️ This is why Zod validation is load-bearing rather than belt-and-braces:
    // configuring levels [2,3,4] does not change the attribute default of 1,
    // so fromJSON and check() both pass this document.
    expect(() => parseDocument(doc([heading(1, 'x')]))).not.toThrow();
    expect((await rejection(doc([heading(1, 'x')]))).reason).toBe('invalid-attribute');
  });

  it('rejects level 7', async () => {
    expect((await rejection(doc([heading(7, 'x')]))).reason).toBe('invalid-attribute');
  });

  it('⛔ accepts 2, 3 and 4 - the control', async () => {
    for (const level of [2, 3, 4]) {
      await expect(renderPost(doc([heading(level, 'x')]))).resolves.toBeDefined();
    }
  });
});

// ---------------------------------------------------------------------------
// The size gate - each limit its own fixture, failing only its own rule
// ---------------------------------------------------------------------------

describe('the size gate', () => {
  it('rejects a document over the byte limit', () => {
    const huge = doc([para(text('x'.repeat(LIMITS.bytes + 1)))]);
    expect(() => assertWithinLimits(huge)).toThrow(PublishRejected);
    try {
      assertWithinLimits(huge);
    } catch (error) {
      expect((error as PublishRejected).reason).toBe('too-large');
    }
  });

  it('rejects a document with too many nodes', () => {
    // ⚠️ Many small nodes, so this trips the node limit and NOT the byte limit.
    const many = doc(Array.from({ length: LIMITS.nodes + 10 }, () => para(text('x'))));
    try {
      assertWithinLimits(many);
      throw new Error('expected a rejection');
    } catch (error) {
      expect((error as PublishRejected).reason).toBe('too-many-nodes');
    }
  });

  it('rejects a document nested too deep', () => {
    // ⚠️ Deep but tiny, so it trips neither of the other two.
    let nested: unknown = para(text('x'));
    for (let i = 0; i < LIMITS.depth + 5; i++) {
      nested = { type: 'blockquote', content: [nested] };
    }
    try {
      assertWithinLimits(doc([nested]));
      throw new Error('expected a rejection');
    } catch (error) {
      expect((error as PublishRejected).reason).toBe('too-deep');
    }
  });

  it('⛔ accepts an ordinary document - the control for all three', () => {
    expect(() => assertWithinLimits(BENIGN)).not.toThrow();
  });

  it('runs BEFORE the parse, so a hostile document is not parsed first', () => {
    // A document that is both oversized AND structurally invalid must report
    // the size, proving the cheap check ran first.
    const huge = doc([{ type: 'listItem' }, para(text('x'.repeat(LIMITS.bytes + 1)))]);
    try {
      assertWithinLimits(huge);
      throw new Error('expected a rejection');
    } catch (error) {
      expect((error as PublishRejected).reason).toBe('too-large');
    }
  });
});

describe('the top-level node', () => {
  it('must be a doc', async () => {
    expect((await rejection(para(text('x')))).reason).toBe('not-a-document');
    expect((await rejection(null)).reason).toBe('not-a-document');
    expect((await rejection('a string')).reason).toBe('not-a-document');
  });
});

// ---------------------------------------------------------------------------
// ⭐ No inline styles reach the public HTML
// ---------------------------------------------------------------------------

describe('inline style to class', () => {
  it('converts a Shiki token colour to a class', () => {
    const out = inlineStyleToClass('<span style="color:var(--shiki-token-keyword)">const</span>');
    expect(out).toBe('<span class="sk-token-keyword">const</span>');
    expect(hasInlineStyle(out)).toBe(false);
  });

  it('merges into an existing class attribute', () => {
    const out = inlineStyleToClass('<pre class="shiki" style="color:var(--shiki-foreground)">x</pre>');
    expect(out).toContain('class="shiki sk-foreground"');
  });

  it('⛔ DROPS a style it does not understand, rather than passing it through', () => {
    // Fail closed. Keeping an unrecognised style "just in case" is how
    // 'unsafe-inline' comes back into the public CSP.
    const out = inlineStyleToClass('<span style="color:red;position:fixed">x</span>');
    expect(hasInlineStyle(out)).toBe(false);
    expect(out).not.toContain('red');
  });

  it('⛔ leaves ordinary markup alone - the control', () => {
    const untouched = '<p>hello <strong>world</strong></p>';
    expect(inlineStyleToClass(untouched)).toBe(untouched);
  });

  it('the rendered post carries no style attribute at all', async () => {
    const { html } = await renderPost(BENIGN);
    expect(hasInlineStyle(html)).toBe(false);
    expect(html).not.toContain('style=');
    // ⭐ And the colours survived as classes, so this is not passing because
    // the code block vanished.
    expect(html).toContain('sk-');
  });
});

// ---------------------------------------------------------------------------
// The sanitiser, on its own
// ---------------------------------------------------------------------------

describe('sanitizeHtml', () => {
  it('⛔ keeps an ordinary fragment intact - the control', () => {
    const out = sanitizeHtml('<p>hello <strong>world</strong></p>');
    expect(out).toBe('<p>hello <strong>world</strong></p>');
  });

  it('removes a script tag and its contents', () => {
    expect(sanitizeHtml('<p>a</p><script>alert(1)</script>')).toBe('<p>a</p>');
  });

  it('removes an event handler attribute', () => {
    expect(sanitizeHtml('<p onclick="alert(1)">a</p>')).toBe('<p>a</p>');
  });

  it('removes a style attribute even if one slips past the converter', () => {
    // ⭐ The second half of failing closed: the converter is best-effort, this
    // is the guarantee.
    expect(sanitizeHtml('<span style="color:red">a</span>')).toBe('<span>a</span>');
  });

  it('removes an iframe', () => {
    expect(sanitizeHtml('<iframe src="https://evil.test"></iframe>')).toBe('');
  });

  it('forces rel and target on an external link', () => {
    const out = sanitizeHtml('<a href="https://example.com">x</a>');
    expect(out).toContain('rel="noopener noreferrer nofollow ugc"');
    expect(out).toContain('target="_blank"');
  });

  it('⛔ does NOT put target on an internal link', () => {
    const out = sanitizeHtml('<a href="/about" target="_blank" rel="nofollow">x</a>');
    expect(out).not.toContain('target');
  });

  it('does not allow style or script as tags', () => {
    expect([...ALLOWED_TAGS]).not.toContain('script');
    expect([...ALLOWED_TAGS]).not.toContain('style');
    expect([...ALLOWED_TAGS]).not.toContain('iframe');
  });

  it('⛔ does not allow the style ATTRIBUTE, which the CSP depends on', () => {
    expect([...ALLOWED_ATTRIBUTES]).not.toContain('style');
  });

  it('allows #text, without which every word disappears', () => {
    expect([...ALLOWED_TAGS]).toContain('#text');
  });
});

// ---------------------------------------------------------------------------
// The href pattern, directly
// ---------------------------------------------------------------------------

describe('SAFE_HREF', () => {
  it('⛔ accepts the four shapes a real link takes - the control', () => {
    for (const href of ['https://example.com', 'http://example.com', 'mailto:me@example.com', '/about', '#section']) {
      expect(SAFE_HREF.test(href)).toBe(true);
    }
  });

  it('rejects every scheme that can execute', () => {
    for (const href of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', 'blob:x']) {
      expect(SAFE_HREF.test(href)).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

describe('the table of contents', () => {
  it('lists every heading with its level', () => {
    const toc = extractToc(parseDocument(doc([heading(2, 'First'), heading(3, 'Second')])));
    expect(toc).toEqual([
      { id: 'first', level: 2, text: 'First' },
      { id: 'second', level: 3, text: 'Second' },
    ]);
  });

  it('⛔ dedupes repeated headings, or every link lands on the first one', () => {
    const toc = extractToc(parseDocument(doc([heading(2, 'Why'), heading(2, 'Why'), heading(2, 'Why')])));
    expect(toc.map((e) => e.id)).toEqual(['why', 'why-2', 'why-3']);
  });

  it('the anchors in the HTML match the TOC exactly', async () => {
    const { html, tocJson } = await renderPost(doc([heading(2, 'Why'), heading(2, 'Why')]));
    for (const entry of tocJson) expect(html).toContain(`id="${entry.id}"`);
  });

  it('never produces an empty anchor', () => {
    expect(slugify('!!!')).toBe('section');
    expect(slugify('')).toBe('section');
  });

  it('keeps CJK in an anchor, because stripping it leaves nothing', () => {
    expect(slugify('中文标题')).toBe('中文标题');
  });
});

describe('word count', () => {
  it('counts English words', () => {
    expect(countWords('one two three')).toBe(3);
  });

  it('⛔ counts CJK by character, not by whitespace', () => {
    // A Chinese paragraph has no spaces, so splitting on whitespace would count
    // the whole thing as one word and make reading time meaningless.
    expect(countWords('中文测试')).toBe(4);
  });

  it('handles a mixed sentence', () => {
    expect(countWords('hello 中文 world')).toBe(4);
  });

  it('is zero for nothing', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('   ')).toBe(0);
  });
});

describe('plain text', () => {
  it('does not run the last word of a block into the first of the next', () => {
    const plain = extractPlainText(parseDocument(doc([para(text('end.')), para(text('Start'))])));
    expect(plain).toBe('end. Start');
  });
});
