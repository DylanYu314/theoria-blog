// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { Editor } from '@tiptap/core';
import type { Editor as ReactEditor } from '@tiptap/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_CSS } from '../src/admin/css';
import { editorExtensions } from '../src/editor/extensions';
import { clampScale, imageSizes, parseScale } from '../src/editor/image-width';
import { Toolbar } from '../src/editor/Toolbar';

/** ⭐ #354. A picture at any width: dragged, slid or typed. */

const HTML =
  '<p>words</p><figure data-type="blogImage" data-size="full" data-align="center">' +
  '<img src="https://img.yoursite.example/a.png" alt="a" width="1200" height="800"><figcaption>c</figcaption></figure>';

let editor: Editor;
let root: Root | undefined;
let host: HTMLElement;

function mount(html = HTML) {
  const element = document.body.appendChild(document.createElement('div'));
  editor = new Editor({ element, extensions: editorExtensions, content: html });
  host = document.body.appendChild(document.createElement('div'));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  act(() => {
    root = createRoot(host);
    root.render(<Toolbar editor={editor as unknown as ReactEditor} />);
  });
}
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  editor?.destroy();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const figure = () => editor.view.dom.querySelector<HTMLElement>('figure.blogimage')!;
const attrs = () => editor.state.doc.child(1).attrs;
const open = () => act(async () => void figure().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
const input = (selector: string) => host.querySelector<HTMLInputElement>(selector)!;
async function type(selector: string, value: string) {
  const el = input(selector);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const pointer = (type: string, clientX: number) => new MouseEvent(type, { clientX, button: 0, bubbles: true });
/** The figure starts at the full 640px column, which jsdom cannot lay out for itself. */
async function drag(by: number, end = 'pointerup') {
  vi.spyOn(figure(), 'getBoundingClientRect').mockReturnValue({ width: 640 } as DOMRect);
  await act(async () => {
    figure().querySelector('.blogimage-handle')!.dispatchEvent(pointer('pointerdown', 100));
    window.dispatchEvent(pointer('pointermove', 100 + by / 2));
    window.dispatchEvent(pointer('pointermove', 100 + by));
  });
  const during = figure().className;
  await act(async () => void window.dispatchEvent(pointer(end, 100 + by)));
  return during;
}

describe('⛔ every percent has a rule, in both stylesheets', () => {
  const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
  const widths = (css: string, prefix: string) =>
    [...strip(css).matchAll(/([^{};]*)\.blogimage-w(\d+) \{ max-width: ([\d.]+)rem; \}/g)]
      .filter((m) => m[1]!.trim() === prefix)
      .map((m) => [Number(m[2]), Number(m[3])]);

  // ⚠️ Written out as arithmetic here, and not with scaleToRem: a test that used the
  // function it checks would move with it. 40rem is the column in post.css.
  const wanted = Array.from({ length: 91 }, (_, i) => [i + 10, Math.round((i + 10) * 4) / 10]);

  it('the reader’s', () => {
    expect(widths(readFileSync('public/post.css', 'utf8'), 'article.post')).toEqual(wanted);
  });
  it('the canvas’s', () => {
    expect(widths(ADMIN_CSS, '.prose')).toEqual(wanted);
  });
});

describe('dragging the handle', () => {
  it.each([
    // The edge of a centred picture moves half as far as its width changes.
    ['center', -160, 50],
    ['left', -160, 75],
    // Right-aligned: the handle is on the left, so inwards is to the right.
    ['right', 160, 75],
  ])('%s: moving %i px from the full column gives %i percent', async (align, by, scale) => {
    mount(HTML.replace('data-align="center"', `data-align="${align}"`));
    await drag(by);
    expect(attrs().scale).toBe(scale);
    expect(figure().className).toContain(`blogimage-w${scale}`);
  });

  it('⛔ writes the document once, on release, so one drag is one undo', async () => {
    mount();
    let writes = 0;
    editor.on('transaction', ({ transaction }) => { if (transaction.docChanged) writes++; });
    const during = await drag(-160);
    expect(during).toContain('blogimage-w50'); // it does follow the pointer
    expect(writes).toBe(1);
    editor.commands.undo();
    expect(attrs().scale).toBeNull();
  });

  it('a cancelled drag puts it back', async () => {
    mount();
    expect(await drag(-160, 'pointercancel')).toContain('blogimage-w50');
    expect(attrs().scale).toBeNull();
    expect(figure().className).toContain('blogimage-full');
  });

  it('stops at the ends', async () => {
    mount();
    await drag(-5000);
    expect(attrs().scale).toBe(10);
    await drag(5000);
    expect(attrs().scale).toBe(100);
  });

  // ⛔ The panel writes ALL the attributes it holds on every change.
  it('⛔ a caption typed after a drag does not undo the drag', async () => {
    mount();
    await open();
    await drag(-160);
    await type('#image-caption', 'moon');
    expect(attrs()).toMatchObject({ caption: 'moon', scale: 50 });
  });
});

describe('the panel', () => {
  it('the slider sets it, and a named width takes over again', async () => {
    mount();
    await open();
    await type('input[type="range"]', '37');
    expect(attrs().scale).toBe(37);
    expect(input('#image-width').value).toBe('37');
    await act(async () => void host.querySelector('[aria-label="Width: inline"]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    expect(attrs()).toMatchObject({ scale: null, size: 'inline' });
    expect(input('#image-width').value).toBe('50');
  });

  it('⛔ a number can be typed digit by digit, and a wrong one changes nothing', async () => {
    mount();
    await open();
    await type('#image-width', '3');
    expect(attrs().scale).toBeNull();
    expect(input('#image-width').value).toBe('3');
    await type('#image-width', '35');
    expect(attrs().scale).toBe(35);
    await type('#image-width', '350');
    expect(attrs().scale).toBe(35);
  });
});

describe('the parts', () => {
  it('the width survives the editor’s own html', () => {
    mount();
    const pos = editor.state.doc.child(0).nodeSize;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...attrs(), scale: 42 }));
    editor.commands.setContent(editor.getHTML());
    expect(attrs().scale).toBe(42);
  });

  it.each([['37', 37], ['9', null], ['101', null], ['37.5', null], ['', null], ['x', null], [null, null]])('data-scale %j reads as %j', (raw, want) => {
    expect(parseScale(raw)).toBe(want);
  });

  it('clamps', () => expect([clampScale(3), clampScale(36.6), clampScale(400)]).toEqual([10, 37, 100]));

  it('a narrow picture asks for a narrow file', () => {
    expect(imageSizes({ size: 'full', scale: 25 })).toBe('(max-width: 10rem) 100vw, 10rem');
    expect(imageSizes({ size: 'inline' })).toBe('(max-width: 20rem) 100vw, 20rem');
    expect(imageSizes({ size: 'full', scale: null })).toBe('(max-width: 40rem) 100vw, 40rem');
  });
});
