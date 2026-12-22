// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { editorExtensions } from '../src/editor/extensions';
import { hasInlineStyle } from '../src/render/inline-style';
import { canonicalColour, paletteClass } from '../src/render/palette';
import { PublishRejected, renderPost } from '../src/render/publish';

/**
 * ⭐ #191. Styled text pasted in from another document could not be published.
 *
 * ⛔ TWO causes, measured, and the issue knew about one:
 *
 *   1. `rgb(163, 183, 193)` — what clipboard HTML carries, and what Chrome 149's
 *      `element.style.color` reads back for a span written `color: #a3b7c1`.
 *      Publish accepted a six-digit hex and nothing else.
 *   2. ⭐ the bigger one: `""`. Tiptap reads the raw `style` text first and falls
 *      back to `element.style.fontSize`, which is the EMPTY STRING for a property
 *      the span does not have (Chrome 149 again). So EVERY pasted coloured span
 *      arrived with `fontSize: ""`, and every sized one with `color: ""` — and
 *      publish refused both over a value nobody set.
 *
 * ⛔ DRIVEN FROM A PASTE through ProseMirror's real `pasteHTML`, never from a mark
 * I typed. My fixtures had always set colours with `setColor`, which writes one
 * attribute and leaves the other null — the one route in that cannot produce `""`.
 */

/**
 * ⚠️ jsdom has no ClipboardEvent, and `pasteHTML` constructs one only to hand it
 * to paste handlers. The HTML is still parsed by jsdom's DOM and Tiptap's own
 * parseHTML — the controls below prove that path produces both bad values.
 */
if (typeof globalThis.ClipboardEvent === 'undefined') {
  (globalThis as { ClipboardEvent?: unknown }).ClipboardEvent = class extends Event {
    readonly clipboardData = null;
  };
}

let editor: Editor | undefined;

afterEach(() => {
  editor?.destroy();
  editor = undefined;
  document.body.innerHTML = '';
});

function paste(html: string): unknown {
  const element = document.createElement('div');
  document.body.appendChild(element);
  editor = new Editor({ element, extensions: editorExtensions, content: '<p></p>' });
  editor.view.pasteHTML(html);
  return editor.getJSON();
}

/** The attrs of the first mark of this type anywhere in the document. */
function markAttrs(json: unknown, type: string): Record<string, unknown> | undefined {
  let found: Record<string, unknown> | undefined;
  const walk = (node: unknown): void => {
    if (found || !node || typeof node !== 'object') return;
    const n = node as { marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: unknown[] };
    const mark = n.marks?.find((m) => m.type === type);
    if (mark) found = mark.attrs ?? {};
    n.content?.forEach(walk);
  };
  walk(json);
  return found;
}

const PASTED_COLOUR = '<p><span style="color: rgb(163, 183, 193);">blue-grey</span></p>';
const PASTED_HEX = '<p><span style="color: #a3b7c1">blue-grey</span></p>';
const PASTED_SIZE = '<p><span style="font-size: 1.25rem">bigger</span></p>';

describe('the paste produces both bad values — the controls for everything below', () => {
  /**
   * ⛔ If either of these stops being true, the publish tests below are
   * exercising a clean mark and would pass against the unfixed code.
   */
  it('a pasted rgb() colour arrives in the document as rgb()', () => {
    expect(markAttrs(paste(PASTED_COLOUR), 'textStyle')?.color).toBe('rgb(163, 183, 193)');
  });

  it('a pasted colour arrives with fontSize "" — not null', () => {
    expect(markAttrs(paste(PASTED_HEX), 'textStyle')).toMatchObject({ color: '#a3b7c1', fontSize: '' });
  });

  it('a pasted size arrives with color "" — not null', () => {
    expect(markAttrs(paste(PASTED_SIZE), 'textStyle')).toMatchObject({ color: '', fontSize: '1.25rem' });
  });
});

describe('a paste publishes (#191)', () => {
  it('rgb() gets the class its hex would get, and no inline style survives', async () => {
    const rendered = await renderPost(paste(PASTED_COLOUR));

    expect(rendered.html).toMatch(/<span class="tc-a3b7c1">blue-grey<\/span>/);
    expect(hasInlineStyle(rendered.html)).toBe(false);
    expect(rendered.palette).toEqual([{ kind: 'tc', value: '#a3b7c1' }]);
  });

  it('a pasted hex colour publishes despite the empty fontSize beside it', async () => {
    const rendered = await renderPost(paste(PASTED_HEX));
    expect(rendered.html).toMatch(/<span class="tc-a3b7c1">blue-grey<\/span>/);
  });

  it('a pasted size publishes despite the empty colour beside it', async () => {
    const rendered = await renderPost(paste(PASTED_SIZE));
    expect(rendered.html).toMatch(/<span class="fs-1-25rem">bigger<\/span>/);
    expect(rendered.palette).toEqual([{ kind: 'fs', value: '1.25rem' }]);
  });

  it('a pasted highlight publishes', async () => {
    const rendered = await renderPost(
      paste('<p><mark style="background-color: rgb(254, 240, 138);">marked</mark></p>'),
    );
    expect(rendered.html).toContain('hl-fef08a');
    expect(rendered.palette).toEqual([{ kind: 'hl', value: '#fef08a' }]);
  });
});

describe('what is still refused', () => {
  const coloured = (color: unknown) => ({
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [{ type: 'text', text: 'x', marks: [{ type: 'textStyle', attrs: { color } }] }],
    }],
  });

  /**
   * ⛔ The other direction. A normaliser that accepted anything would look like
   * generosity and put an unrenderable class on the page.
   */
  it.each([
    'rgb(300, 0, 0)',
    'rgb(-1, 0, 0)',
    'rgb(1, 2)',
    'rgb(1, 2, 3, 4)',
    'rgba(163, 183, 193, 0.5)',
    'rgb(potato, 0, 0)',
    'rgb(1.5, 2, 3)',
    'rgb(10%, 20%, 30%)',
    'red',
    '#abc',
  ])('%s', async (colour) => {
    await expect(renderPost(coloured(colour))).rejects.toBeInstanceOf(PublishRejected);
  });

  /** ⚠️ The control for the table: the same document with a good colour publishes. */
  it('control: the same document with rgb(163, 183, 193) publishes', async () => {
    await expect(renderPost(coloured('rgb(163, 183, 193)'))).resolves.toBeTruthy();
  });

  /**
   * ⛔ Treating "" as unset must not quietly widen into treating anything blank
   * as fine AND rendering it — the empty value must produce no class at all.
   */
  it('an empty colour publishes as uncoloured text, with no class', async () => {
    const rendered = await renderPost(coloured('   '));
    expect(rendered.html).toMatch(/^<p>(<span>)?x(<\/span>)?<\/p>$/);
    expect(rendered.palette).toEqual([]);
  });
});

describe('one colour, one class', () => {
  it('every spelling of a colour canonicalises to the same hex', () => {
    expect(canonicalColour('rgb(163, 183, 193)')).toBe('#a3b7c1');
    expect(canonicalColour('rgb(163,183,193)')).toBe('#a3b7c1');
    expect(canonicalColour(' RGB(163, 183, 193) ')).toBe('#a3b7c1');
    expect(canonicalColour('#A3B7C1')).toBe('#a3b7c1');
    expect(canonicalColour('rgb(0, 0, 0)')).toBe('#000000');
    expect(canonicalColour('rgb(255, 255, 255)')).toBe('#ffffff');
  });

  it('so the class is the same, and the dedupe in the generated palette holds', () => {
    expect(paletteClass('tc', 'rgb(163, 183, 193)')).toBe('tc-a3b7c1');
    expect(paletteClass('hl', 'rgb(0, 0, 0)')).toBe('hl-000000');
  });
});
