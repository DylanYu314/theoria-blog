// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { editorExtensions } from '../src/editor/extensions';
import { EDITOR_ATTRIBUTES } from '../src/editor/editor-props';
import { IMAGE_CLICK_EVENT } from '../src/editor/blog-image';
import type { BlogImageAttrs, ImageClickDetail } from '../src/editor/blog-image';

/**
 * ⭐ Issue #204. The node view had no `update`, so ProseMirror threw it away and
 * built a new one on every attribute change — and the image panel writes an
 * attribute on every keystroke. Typing an eleven-character caption made eleven new
 * <figure> elements and eleven new <img> elements.
 *
 * ⛔ A brand new <img> has loaded nothing. In a browser each one starts its own
 * fetch of the same src, usually answered from cache, and shows nothing at all
 * while it is in flight. jsdom loads no images, so every assertion I already had
 * about the canvas passed happily with the element being rebuilt each character.
 *
 * ⚠️ What this file measures is ELEMENT IDENTITY, which jsdom gets exactly right.
 * Whether the browser then refetches is a browser behaviour I am not pretending to
 * test; not replacing the element is the thing under my control.
 */

const SRC = 'https://img.yoursite.example/media/1.webp';
const OTHER_SRC = 'https://img.yoursite.example/media/2.webp';

const IMAGE_HTML =
  '<figure data-type="blogImage" data-size="full" data-blurhash="LKO2?U%2Tw=w]~RB">' +
  `<img src="${SRC}" alt="first alt" width="1200" height="800">` +
  '<figcaption></figcaption></figure>';

let editor: Editor;

function makeEditor(): Editor {
  const element = document.createElement('div');
  document.body.appendChild(element);
  editor = new Editor({
    element,
    extensions: editorExtensions,
    content: `<p>dw</p>${IMAGE_HTML}`,
    editorProps: { attributes: { ...EDITOR_ATTRIBUTES } },
  });
  return editor;
}

afterEach(() => {
  vi.restoreAllMocks();
  editor?.destroy();
  document.body.innerHTML = '';
});

function imagePos(): number {
  let pos = -1;
  editor.state.doc.descendants((node, at) => {
    if (node.type.name === 'blogImage') pos = at;
  });
  if (pos < 0) throw new Error('no blogImage in the document');
  return pos;
}

/** Writes attributes the way the image panel does: at a position, by markup. */
function setAttrs(patch: Partial<BlogImageAttrs>): void {
  const pos = imagePos();
  const attrs = { ...editor.state.doc.nodeAt(pos)!.attrs, ...patch };
  editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, attrs));
}

const figure = (): HTMLElement =>
  (editor.view.dom as HTMLElement).querySelector<HTMLElement>('figure.blogimage')!;
const img = (): HTMLImageElement => figure().querySelector('img')!;

describe('⛔ the image element survives an attribute change (#204)', () => {
  /**
   * ⛔ THE REGRESSION, driven the way a caption is actually typed: one attribute
   * write per character.
   */
  it('typing a caption keeps the same figure and the same img', () => {
    makeEditor();
    const firstFigure = figure();
    const firstImg = img();

    let caption = '';
    for (const character of 'a dandelion') {
      caption += character;
      setAttrs({ caption });
    }

    expect(figure(), 'the figure was rebuilt').toBe(firstFigure);
    expect(img(), 'the img was rebuilt, so it starts its load again').toBe(firstImg);
    // ⛔ And it is actually showing what I typed, or "same element" is just a
    // node view that stopped listening.
    expect(figure().querySelector('figcaption')?.textContent).toBe('a dandelion');
  });

  it('and so do an alt change and a size change', () => {
    makeEditor();
    const firstImg = img();

    setAttrs({ alt: 'a dandelion seed head' });
    setAttrs({ size: 'inline' });

    expect(img()).toBe(firstImg);
    expect(img().getAttribute('alt')).toBe('a dandelion seed head');
    expect(figure().className).toContain('blogimage-inline');
    expect(figure().dataset.size).toBe('inline');
  });

  /**
   * ⛔ BOTH DIRECTIONS, and this is the assertion that catches the obvious wrong
   * fix. An `update` that returns true and touches nothing keeps its element
   * perfectly and stops reflecting the document — the picture would be right and
   * every caption I typed would be invisible.
   *
   * ⚠️ The empty-caption placeholder is in here too, because it is a branch:
   * clearing a caption must put the hint back, not leave the old words.
   */
  it('⛔ every attribute is redrawn, including back to empty', () => {
    makeEditor();
    setAttrs({ caption: 'shot at dusk' });
    expect(figure().querySelector('figcaption')?.textContent).toBe('shot at dusk');
    expect(figure().querySelector<HTMLElement>('figcaption')?.dataset.empty).toBeUndefined();

    setAttrs({ caption: '' });
    expect(figure().querySelector('figcaption')?.textContent).toBe('Add a caption…');
    expect(figure().querySelector<HTMLElement>('figcaption')?.dataset.empty).toBe('true');
  });
});

describe('⛔ the src is only written when it changed', () => {
  /**
   * ⭐ The point of the whole issue is not to refetch. Keeping the element and then
   * assigning `src` the value it already holds would look identical to a fix and
   * put the load back, so the assignment is counted.
   *
   * ⚠️ It spies on the PROTOTYPE setter, because that is where the assignment
   * lands. A spy on the element would be a different object after a rebuild and
   * would silently count nothing — which is the failure this whole file is about.
   */
  function countSrcWrites(): { writes: string[] } {
    const writes: string[] = [];
    const descriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
    vi.spyOn(HTMLImageElement.prototype, 'src', 'set').mockImplementation(function (
      this: HTMLImageElement,
      value: string,
    ) {
      writes.push(value);
      descriptor.set!.call(this, value);
    });
    return { writes };
  }

  it('a caption change writes no src at all', () => {
    makeEditor();
    const counter = countSrcWrites();

    setAttrs({ caption: 'shot at dusk' });
    setAttrs({ caption: 'shot at dusk, badly' });

    expect(counter.writes, 'the src was reassigned by a caption change').toEqual([]);
  });

  /**
   * ⛔ THE CONTROL. "No src writes" is an empty-result assertion, and an empty
   * result is the easiest thing in this repo to get right for the wrong reason — a
   * spy that never fires and a node view that never redraws look identical. A real
   * src change must come through.
   */
  it('⛔ but a real src change does write it', () => {
    makeEditor();
    const counter = countSrcWrites();

    setAttrs({ src: OTHER_SRC });

    expect(counter.writes).toEqual([OTHER_SRC]);
    expect(img().getAttribute('src')).toBe(OTHER_SRC);
  });
});

describe('⛔ clicking a changed image opens the panel on its CURRENT attributes', () => {
  /**
   * ⛔ THIS IS THE BUG THE FIX INVITES, and it did not exist before it. The click
   * handler closed over the attrs the view was built with, which was harmless only
   * because the view was thrown away on every change. Keeping the view alive makes
   * that closure stale — so clicking the image would hand the panel the OLD caption,
   * and the next keystroke would write the old value back over the new one.
   */
  it('dispatches the caption as it is now, not as it was when the view was built', () => {
    makeEditor();
    const seen: ImageClickDetail[] = [];
    const listen = (event: Event) => seen.push((event as CustomEvent<ImageClickDetail>).detail);
    document.addEventListener(IMAGE_CLICK_EVENT, listen);

    try {
      setAttrs({ caption: 'shot at dusk', alt: 'a dandelion seed head' });
      figure().dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(seen).toHaveLength(1);
      const detail = seen[0]!;
      expect(detail.attrs.caption).toBe('shot at dusk');
      expect(detail.attrs.alt).toBe('a dandelion seed head');
      // ⭐ The control: the position still has to be the real one, or this test
      // would pass against a handler that dispatches a hard-coded detail.
      expect(detail.pos).toBe(imagePos());
    } finally {
      document.removeEventListener(IMAGE_CLICK_EVENT, listen);
    }
  });
});
