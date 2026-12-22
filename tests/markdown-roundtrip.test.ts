// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { editorExtensions } from '../src/editor/extensions';
import { fromMarkdown, splitTitle, toMarkdown } from '../src/editor/markdown';
import { renderPost } from '../src/render/publish';

/**
 * ⭐ #246. Markdown → the editor → markdown, BYTE-STABLE, through the real editor's
 * parser — the import path is markdown-it's HTML into the same setContent a paste
 * uses, so testing the converter on its own would prove the converter, not the import.
 */

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  document.body.innerHTML = '';
});

function load(markdown: string): Editor {
  const element = document.createElement('div');
  document.body.appendChild(element);
  editor = new Editor({ element, extensions: editorExtensions, content: fromMarkdown(markdown).html });
  return editor;
}

const nodeTypes = (e: Editor) => {
  const types = new Set<string>();
  e.state.doc.descendants((node) => {
    types.add(node.type.name);
    for (const mark of node.marks) types.add(`mark:${mark.type.name}`);
  });
  return types;
};

/** ⛔ Every node the serializer handles, written the way export writes it. */
const CORPUS = `## A heading

Some **bold**, *italic*, ~~struck~~, \`code\` and a [link](https://example.org/x), with a dollar \\$5 that is not maths.

Inline maths $x^2 + y^2$ in a sentence.

$$
\\sum_{i=1}^n i
$$

- one
- two

1. first
2. second

> Quoted, plainly.

\`\`\`ts
const x = 1;
\`\`\`

---

| A | B |
| --- | --- |
| 1 | 2 |

> [!NOTE]
> A note.

> [!WARNING]
> A warning.

> [!CAUTION]
> A danger.

<details>
<summary>More</summary>

Hidden until opened.

</details>

![A photograph](https://img.yoursite.example/posts/2026/09/01ABCDEFGHJKMNPQRSTVWXYZ01.png "A caption")

https://youtu.be/dQw4w9WgXcQ

A line\\
broken.
`;

describe('the round trip', () => {
  it('md → editor → md gives back the same bytes', () => {
    expect(toMarkdown(load(CORPUS).state.doc).markdown).toBe(CORPUS);
  });

  /** ⛔ The control: byte-stable is easy if things are silently lost both ways. */
  it('and every node really came through as its node, not as text', () => {
    const types = nodeTypes(load(CORPUS));
    for (const type of [
      'heading', 'paragraph', 'bulletList', 'orderedList', 'listItem', 'blockquote', 'codeBlock', 'horizontalRule',
      'table', 'tableRow', 'tableHeader', 'tableCell', 'callout', 'details', 'detailsSummary', 'detailsContent',
      'blogImage', 'linkEmbed', 'inlineMath', 'blockMath', 'hardBreak',
      'mark:bold', 'mark:italic', 'mark:strike', 'mark:code', 'mark:link',
    ]) {
      expect(types, type).toContain(type);
    }
  });

  it('a callout keeps its kind, maths keeps its latex, the image its caption, the embed its url', () => {
    const json = JSON.stringify(load(CORPUS).getJSON());
    expect(json).toContain('"kind":"warning"');
    expect(json).toContain('"kind":"danger"');
    expect(json).toContain('"latex":"x^2 + y^2"');
    expect(json).toContain('"caption":"A caption"');
    expect(json).toContain('"url":"https://youtu.be/dQw4w9WgXcQ"');
    // ⚠️ the escaped dollar is a dollar in the text, not the start of maths
    expect(load('A dollar \\$5 and \\$6.').getText()).toBe('A dollar $5 and $6.');
  });
});

describe('export says what it dropped', () => {
  const editorWith = (html: string) => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    editor = new Editor({ element, extensions: editorExtensions, content: html });
    return editor;
  };

  it('a colour, a highlight and underline are counted — the words are kept', () => {
    const e = editorWith('<p><span style="color: #a3b7c1">blue</span> <mark data-color="#fef08a">lit</mark> <u>under</u> <span style="color: #a3b7c1">again</span></p>');
    const { markdown, dropped } = toMarkdown(e.state.doc);
    expect(markdown).toBe('blue lit under again\n');
    expect(dropped).toEqual(expect.arrayContaining(['text colour (2)', 'highlight', 'underline']));
  });

  /** ⛔ The other direction: a post with nothing markdown lacks reports nothing. */
  it('a plain post reports nothing', () => {
    expect(toMarkdown(editorWith('<p>Just <strong>words</strong>.</p>').state.doc).dropped).toEqual([]);
  });
});

describe('import goes through the same gates as the editor', () => {
  /**
   * ⛔ The XSS corpus, from a .md file, into the editor's schema and then publish's own
   * render — the LAST stage's output is what is asserted.
   */
  it('script, event handlers and javascript: links do not survive to the published page', async () => {
    const md = `<script>alert(1)</script>

<img src="x" onerror="alert(1)">

[click](javascript:alert(1))

<p onclick="alert(1)">hello</p>
`;
    const { html } = await renderPost(load(md).getJSON());
    expect(html).not.toMatch(/<script|onerror|onclick/i);
    // ⚠️ markdown-it refuses to make a javascript: link, so it stays as TEXT — the
    // characters are on the page, inert. What must never exist is it as an attribute.
    expect(html).not.toMatch(/href="javascript:/i);
    expect(html).toContain('[click](javascript:alert(1))');
    expect(html).toContain('hello');
  });

  it('an image from another host is left out, and named', () => {
    const { html, notes } = fromMarkdown('![x](https://tracker.example/pixel.gif)\n');
    expect(html).not.toContain('tracker.example');
    expect(notes).toEqual(['the image https://tracker.example/pixel.gif is not on the media host, so it was left out — upload it instead']);
  });

  it('the first # heading is the title, and is not repeated in the body', () => {
    expect(splitTitle('# My post\n\nBody text.\n')).toEqual({ title: 'My post', body: 'Body text.\n' });
    expect(splitTitle('Body with no title.\n')).toEqual({ title: null, body: 'Body with no title.\n' });
  });
});
