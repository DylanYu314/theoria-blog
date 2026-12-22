// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import type { Editor as ReactEditor } from '@tiptap/react';
import { editorExtensions } from '../src/editor/extensions';
import { EDITOR_ATTRIBUTES } from '../src/editor/editor-props';
import { Toolbar } from '../src/editor/Toolbar';
import { ADMIN_CSS } from '../src/admin/css';

/**
 * ⭐ Issue #201. The first image I ever got into a post, and typing a caption
 * deleted it. One character landed; the second replaced the picture.
 *
 * ⛔ WHY it happened is the part worth holding onto. `update()` ran
 * `chain().focus().setNodeSelection(pos)` on every keystroke — so focus went back
 * to the canvas and the image became a NodeSelection, and a character typed over
 * a NodeSelection REPLACES the selected node. The maths panel makes the identical
 * call and is correct, because it applies on commit rather than on change.
 *
 * ⚠️ What this environment can and cannot see, measured rather than assumed:
 * jsdom will NOT move `document.activeElement` off an input onto a contenteditable
 * div, so the focus theft itself is invisible here. The NodeSelection is not —
 * and it is the half that makes the next keystroke destructive.
 */

const IMAGE_SRC = 'https://img.yoursite.example/media/1.webp';

const IMAGE_HTML =
  '<figure data-type="blogImage" data-size="full" data-blurhash="LKO2?U%2Tw=w]~RB">' +
  `<img src="${IMAGE_SRC}" alt="" width="1200" height="800">` +
  '<figcaption></figcaption></figure>';

let root: Root | undefined;
let host: HTMLElement;
let editor: Editor;

/** Set when the panel tells the canvas to take focus back. See routeKeystroke. */
let focusTaken = false;

/**
 * ⚠️ The default fixture puts text BEFORE the image, so the image is not at
 * position 0 and a position bug cannot pass by landing on the right answer.
 */
function mount(content = `<p>dw</p>${IMAGE_HTML}`): void {
  const element = document.createElement('div');
  document.body.appendChild(element);
  editor = new Editor({
    element,
    extensions: editorExtensions,
    content,
    editorProps: { attributes: { ...EDITOR_ATTRIBUTES } },
  });

  focusTaken = false;
  const realFocus = editor.view.focus.bind(editor.view);
  vi.spyOn(editor.view, 'focus').mockImplementation(() => {
    focusTaken = true;
    realFocus();
  });

  // ⛔ The REAL stylesheet, so the position assertions below read the rules the
  // admin page ships rather than a copy of them.
  const style = document.createElement('style');
  style.textContent = ADMIN_CSS;
  document.head.appendChild(style);

  // The class the panel rules are scoped under, so the real ones apply.
  host = document.createElement('div');
  host.className = 'toolbar';
  document.body.appendChild(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  act(() => {
    root = createRoot(host);
    root.render(<Toolbar editor={editor as unknown as ReactEditor} />);
  });
}

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.restoreAllMocks();
  editor?.destroy();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

function imageAttrs(): Record<string, unknown> | null {
  let attrs: Record<string, unknown> | null = null;
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'blogImage') attrs = node.attrs;
  });
  return attrs;
}

/** ⛔ The LAST stage: what the node view actually drew in the canvas. */
function figure(): HTMLElement | null {
  return (editor.view.dom as HTMLElement).querySelector<HTMLElement>('figure.blogimage');
}

/** Drives the node view's own click handler, not a hand-written pos and attrs. */
async function clickTheImage(): Promise<void> {
  const drawn = figure();
  if (!drawn) throw new Error('the node view drew no figure to click');
  await act(async () => {
    drawn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

function field(id: 'image-alt' | 'image-caption'): HTMLInputElement {
  const input = host.querySelector<HTMLInputElement>(`#${id}`);
  if (!input) throw new Error(`the panel has no ${id} field`);
  return input;
}

/**
 * ⛔ Tiptap's `focus()` calls `view.focus()` inside a requestAnimationFrame, so
 * the spy below has not fired when the keystroke returns. The control for the
 * focus assertion passed against the ORIGINAL destructive code until this flush
 * was added — the test was reading a spy that had not been called yet.
 */
async function flushFrames(): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    });
  }
}

/** A React-visible edit of a controlled input, the way the browser makes one. */
const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;

async function setFieldValue(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    nativeValue?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** One character straight into the canvas, through ProseMirror's own input path. */
function typeIntoCanvas(character: string): void {
  const { from, to } = editor.state.selection;
  const handled = editor.view.someProp('handleTextInput', (fn) =>
    fn(editor.view, from, to, character, () => editor.state.tr),
  );
  if (!handled) editor.view.dispatch(editor.state.tr.insertText(character));
}

/**
 * ⭐ Types one character wherever a BROWSER would put it.
 *
 * ⛔ This is the bit jsdom cannot do for me. A real `.focus()` on the canvas
 * moves `document.activeElement`, so the NEXT keystroke goes to the canvas and
 * not to the caption box — jsdom refuses to focus a contenteditable div, so
 * `activeElement` stays on the input and every character lands harmlessly. The
 * observable jsdom does give me is the `view.focus()` call itself, so this
 * performs the move the browser would perform.
 *
 * ⚠️ That makes this a MODEL of the browser, and models are where I have put
 * bugs before. It is paired with the premise test below, which measures the
 * destructive half for real.
 */
async function typeAsABrowserWould(input: HTMLInputElement, text: string): Promise<void> {
  for (const character of text) {
    if (focusTaken) {
      typeIntoCanvas(character);
      continue;
    }
    await setFieldValue(input, input.value + character);
    await flushFrames();
  }
}

describe('⛔ the premise: a character over a selected image replaces it', () => {
  /**
   * ⭐ This test exists because the sentence "the second keystroke deletes the
   * image" was an explanation before it was a measurement, and an explanation I
   * wrote is not evidence. It asserts ProseMirror's behaviour directly, so the
   * two tests below are known to be guarding something real.
   *
   * ⚠️ It must keep passing. It is not the fix; it is the reason the fix matters.
   */
  it('one typed character turns the figure into a paragraph', async () => {
    mount();
    expect(imageAttrs()).not.toBeNull();

    let imagePos = -1;
    editor.state.doc.descendants((node, at) => {
      if (node.type.name === 'blogImage') imagePos = at;
    });
    expect(imagePos, 'no blogImage in the fixture').toBeGreaterThan(0);

    editor.view.dispatch(
      editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, imagePos)),
    );
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);

    typeIntoCanvas('b');

    expect(imageAttrs(), 'ProseMirror did NOT replace the selected node').toBeNull();
    expect(editor.getText()).toContain('b');
  });
});

describe('typing a caption (#201)', () => {
  /**
   * ⛔ THE REGRESSION, in the shape I actually hit it: a whole caption typed one
   * character at a time, and the picture still there afterwards.
   */
  it('⛔ types a whole caption and the image survives it', async () => {
    mount();
    await clickTheImage();

    await typeAsABrowserWould(field('image-caption'), 'a dandelion');

    expect(imageAttrs(), 'the image was deleted while I typed the caption').not.toBeNull();
    expect(imageAttrs()?.caption).toBe('a dandelion');
    expect(imageAttrs()?.src).toBe(IMAGE_SRC);
  });

  /**
   * ⭐ The precise assertion, and the one that fails in this environment with the
   * fix removed: the selection the destructive test above needs must never be
   * created by a keystroke in the panel.
   *
   * ⚠️ Nothing else produces it — measured: after clicking the image the
   * selection is a plain text selection at the paragraph, so a NodeSelection here
   * can only have come from `update()`.
   */
  it('⛔ leaves no NodeSelection on the image, which is what made the next key fatal', async () => {
    mount();
    await clickTheImage();
    expect(
      editor.state.selection,
      'clicking the image already selected the node, so this test cannot tell where one came from',
    ).not.toBeInstanceOf(NodeSelection);

    await setFieldValue(field('image-caption'), 'a');

    expect(imageAttrs()?.caption, 'the keystroke did not reach the node at all').toBe('a');
    expect(editor.state.selection).not.toBeInstanceOf(NodeSelection);
  });

  /** ⭐ The other half of the same call: the canvas must not take focus back. */
  it('⛔ does not hand focus back to the canvas', async () => {
    mount();
    await clickTheImage();
    focusTaken = false;

    await setFieldValue(field('image-caption'), 'a');
    await flushFrames();

    expect(imageAttrs()?.caption, 'the keystroke did not reach the node at all').toBe('a');
    expect(focusTaken, 'the panel told the canvas to take focus mid-keystroke').toBe(false);
  });

  /**
   * ⛔ The panel's `pos` was read when I clicked the image, and editing the canvas
   * above it moves the image without telling the panel. Writing the image's whole
   * attribute set over whatever now sits at that number silently corrupts another
   * node.
   *
   * ⛔ THE FIRST VERSION OF THIS TEST PASSED WITH THE GUARD DELETED, and the
   * reason is worth the words. It asserted the document was UNCHANGED — and with
   * the guard gone `setNodeMarkup` at a stale position inside a text node THROWS
   * ("NodeType.create can't construct text nodes"), which also leaves the document
   * unchanged. I had measured an exception and called it a refusal.
   *
   * ⭐ So the fixture is arranged so that the stale position lands exactly on the
   * start of a CENTRED PARAGRAPH: 'wxyz' shifts the image four positions, and four
   * is the distance between the two paragraph starts. There `setNodeMarkup`
   * succeeds, keeps the paragraph's type and computes its attributes fresh — so
   * the alignment is silently reset, and the guard is the only thing that stops it.
   *
   * ⚠️ The premise is asserted, not assumed. If that arithmetic ever stops landing
   * on a paragraph boundary this test goes back to passing for the throw, so it
   * says so instead.
   */
  it('⛔ refuses rather than writing image attributes over a stale position', async () => {
    mount(`<p>ab</p><p style="text-align: center">cd</p>${IMAGE_HTML}`);
    let stale = -1;
    editor.state.doc.descendants((node, at) => {
      if (node.type.name === 'blogImage') stale = at;
    });
    await clickTheImage();

    // Four characters into the first paragraph: the image moves, the panel's
    // remembered position does not.
    await act(async () => {
      editor.chain().insertContentAt(1, 'wxyz').run();
    });

    // ⭐ THE PREMISE. The stale position must now be a node boundary of another
    // type, or this test measures an exception rather than the guard.
    const standingAt = editor.state.doc.nodeAt(stale);
    expect(standingAt?.type.name, 'the fixture no longer lands on a paragraph start').toBe(
      'paragraph',
    );
    expect(standingAt?.attrs.textAlign).toBe('center');

    await setFieldValue(field('image-caption'), 'shot at dusk');
    await flushFrames();

    // ⛔ The paragraph keeps its own attributes.
    expect(editor.state.doc.nodeAt(stale)?.attrs.textAlign).toBe('center');
    // And the image is untouched.
    expect(imageAttrs()).toMatchObject({ src: IMAGE_SRC, caption: '', size: 'full' });
  });

  /**
   * ⛔ BOTH DIRECTIONS. A panel that wrote nothing at all would pass every
   * assertion above — this is the one that fails if the fix is "do less".
   *
   * ⚠️ And it reads the figure the node view DREW, not only the node's attrs:
   * a correct attribute the canvas never redraws is the bug I would hit next.
   */
  it('⛔ still writes alt, caption and size all the way through to the canvas', async () => {
    mount();
    await clickTheImage();

    await setFieldValue(field('image-alt'), 'a dandelion seed head');
    await setFieldValue(field('image-caption'), 'shot at dusk');

    const wide = host.querySelector<HTMLButtonElement>('button[aria-label="Width: wide"]');
    if (!wide) throw new Error('the panel has no wide button');
    await act(async () => {
      wide.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });

    expect(imageAttrs()).toMatchObject({
      alt: 'a dandelion seed head',
      caption: 'shot at dusk',
      size: 'wide',
      src: IMAGE_SRC,
      // ⚠️ setNodeMarkup replaces the whole attribute set rather than merging, so
      // these two are here to catch a patch that drops what it was not given.
      width: 1200,
      height: 800,
    });

    const drawn = figure();
    expect(drawn?.querySelector('img')?.getAttribute('alt')).toBe('a dandelion seed head');
    expect(drawn?.querySelector('figcaption')?.textContent).toBe('shot at dusk');
    expect(drawn?.className).toContain('blogimage-wide');
  });
});

/**
 * ⭐ #214. The canvas has to DRAW the alignment, not merely store it.
 *
 * ⛔ I found this gap by breaking it: with the align class removed from the node
 * view's className, all 1,250 tests passed. The published renderer had its own
 * tests, the stylesheets had theirs, and nothing checked the thing between them —
 * so the editor would have shown a centred image while the reader got a
 * right-aligned one. That is the #141/#142 shape again: the screen whose job is
 * showing me the page showing me something else.
 */
describe('⛔ aligning an image in the canvas (#214)', () => {
  it('⛔ the node view draws the alignment class', async () => {
    mount();
    await clickTheImage();

    const right = host.querySelector<HTMLButtonElement>('button[aria-label="Align: right"]');
    expect(right, 'the panel offers no alignment buttons').not.toBeNull();
    await act(async () => {
      right!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });

    expect(imageAttrs()?.align).toBe('right');
    // ⛔ The LAST stage the canvas has: what the node view actually drew.
    expect(figure()?.className).toContain('blogimage-align-right');
    expect(figure()?.dataset.align).toBe('right');
  });

  /**
   * ⛔ BOTH DIRECTIONS. A node view that appended `align-right` unconditionally
   * would pass the test above.
   */
  it('⛔ and changes it again rather than accumulating classes', async () => {
    mount();
    await clickTheImage();

    for (const align of ['right', 'left']) {
      const swatch = host.querySelector<HTMLButtonElement>(`button[aria-label="Align: ${align}"]`);
      await act(async () => {
        swatch!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      });
    }

    expect(figure()?.className).toContain('blogimage-align-left');
    expect(figure()?.className).not.toContain('blogimage-align-right');
  });

  /**
   * ⛔ `setNodeMarkup` replaces the WHOLE attribute set (#201), so the risk an
   * alignment button adds is silently dropping everything it was not given.
   */
  it('⛔ aligning keeps the caption, the alt text, the size and the src', async () => {
    mount();
    await clickTheImage();

    await setFieldValue(field('image-alt'), 'a dandelion seed head');
    await setFieldValue(field('image-caption'), 'shot at dusk');
    const wide = host.querySelector<HTMLButtonElement>('button[aria-label="Width: wide"]');
    await act(async () => {
      wide!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });

    const right = host.querySelector<HTMLButtonElement>('button[aria-label="Align: right"]');
    await act(async () => {
      right!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });

    expect(imageAttrs()).toMatchObject({
      align: 'right',
      size: 'wide',
      alt: 'a dandelion seed head',
      caption: 'shot at dusk',
      src: IMAGE_SRC,
      width: 1200,
      height: 800,
    });
  });

  /** A fresh image is centred, which is what the blog already rendered. */
  it('an image with no alignment set draws as centre', async () => {
    mount();
    expect(figure()?.className).toContain('blogimage-align-center');
  });
});

/**
 * ⭐ #201, the other half of the same screenshot: the panel opened off the right
 * edge and every label in it was cut in half — "ALT TEXT — WHA…", "CAPTION — SHO…".
 *
 * ⛔ The cause was `left: 0` on a 22rem box inside `.imagepanel`, which sits near
 * the right-hand end of a wrapping toolbar. `max-width: calc(100vw - 2rem)` was
 * already there and did nothing, because it constrains a panel's WIDTH and the
 * problem was its POSITION. A box whose left edge is already at x=1300 is off the
 * screen at any width.
 *
 * ⚠️ jsdom does no layout, so it cannot tell me the panel FITS. What it does
 * resolve is the cascade — measured — so it can tell me which element the panel is
 * positioned against, which is the thing that was wrong. The final "it fits" is my
 * own eyes at the narrowest window I use, and I am saying so rather than pretending
 * a test covers it.
 */
describe('⛔ the panel is anchored to the toolbar, not to its button (#201)', () => {
  /** The nearest ancestor that an absolutely-positioned child resolves against. */
  function containingBlock(element: HTMLElement): HTMLElement | null {
    let parent = element.parentElement;
    while (parent) {
      if (getComputedStyle(parent).position !== 'static') return parent;
      parent = parent.parentElement;
    }
    return null;
  }

  it('the rendered panel resolves against the toolbar', async () => {
    mount();
    await clickTheImage();

    const panel = host.querySelector<HTMLElement>('.imageform');
    if (!panel) throw new Error('the panel did not open');

    // ⭐ The control: the reading is only valid if the stylesheet reached this
    // element at all. An unstyled panel is `static`, and every ancestor of a
    // static box is a candidate — so the walk above would return the wrong
    // answer confidently.
    expect(getComputedStyle(panel).position, 'the admin stylesheet did not apply').toBe('absolute');

    const anchor = containingBlock(panel);
    expect(anchor, 'the panel resolves against the page, not the toolbar').not.toBeNull();
    expect(anchor?.classList.contains('toolbar')).toBe(true);
    // ⛔ And specifically NOT its own button's wrapper, which is what it was.
    expect(anchor?.classList.contains('imagepanel')).toBe(false);
  });
});
