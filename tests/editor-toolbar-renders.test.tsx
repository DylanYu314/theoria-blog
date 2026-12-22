// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Editor } from '@tiptap/core';
import { editorExtensions } from '../src/editor/extensions';
import { EDITOR_ATTRIBUTES } from '../src/editor/editor-props';
import { Toolbar } from '../src/editor/Toolbar';
import type { Editor as ReactEditor } from '@tiptap/react';

/**
 * ⭐ A smoke test for the whole toolbar, which nothing else covers.
 *
 * ⛔ Four issues this session changed it — #142, #143, #146 and #148 — and the
 * pieces are tested individually while nothing ever rendered the thing they are
 * pieces of. A crash in any one of them reaches me the first time I open the
 * editor, and the tests stay green.
 *
 * ⚠️ It renders, it does not click. Effects do not run in
 * `renderToStaticMarkup`, so this asserts the closed, first-paint state — which
 * is the state a crash would happen in.
 */

function toolbar(): string {
  const element = document.createElement('div');
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: editorExtensions,
    content: '<p>hello</p>',
    editorProps: { attributes: { ...EDITOR_ATTRIBUTES } },
  });
  return renderToStaticMarkup(<Toolbar editor={editor as unknown as ReactEditor} />);
}

describe('the toolbar renders', () => {
  it('⛔ the control - it produces a real toolbar, not an empty string', () => {
    const html = toolbar();
    expect(html).toContain('role="toolbar"');
    expect(html.length).toBeGreaterThan(1000);
  });

  it.each([
    ['Bold', 'the oldest button, so a total failure shows here first'],
    ['Callout: warning', '#122'],
    ['Insert table', '#122'],
    ['Collapsible section', '#122'],
    ['Inline maths', '#146 — this did not exist before today'],
    ['Maths block', '#146'],
    ['Emoji', '#148'],
    ['Insert image', '#112 — this did not exist before today'],
    ['Clear formatting', '#70'],
  ])('offers %s (%s)', (label) => {
    expect(toolbar()).toContain(`aria-label="${label}"`);
  });

  /**
   * ⛔ Closed by default, both panels. An emoji panel or a LaTeX box open on
   * first paint would cover the document every time the page loads.
   */
  it('with the emoji, maths and image panels closed', () => {
    const html = toolbar();
    expect(html).not.toContain('Search');
    expect(html).not.toContain('aria-label="LaTeX"');
    expect(html).not.toContain('Skin tone');
    // ⚠️ #112: the alt/caption panel only appears once an image is clicked.
    expect(html).not.toContain('aria-label="Image"');
    expect(html).not.toContain('Alt text');
  });

  /**
   * ⛔ #112. The file input is a real <input type="file"> inside a <label>, not
   * a button reaching into a ref — native, and keyboard-reachable. The lint rule
   * that rejected the ref version was right to.
   */
  it('and the image picker is a real file input in a label', () => {
    const html = toolbar();
    expect(html).toContain('type="file"');
    expect(html).toContain('accept="image/png');
    expect(html).toMatch(/<label[^>]*imagepick/);
  });

  /**
   * ⚠️ And the 118 KB dataset must not be in the first paint either — the panel
   * loads it on open. Searching the markup for a name only the full set has.
   */
  it('and no emoji dataset in the markup', () => {
    expect(toolbar()).not.toContain('grinning face');
  });
});
