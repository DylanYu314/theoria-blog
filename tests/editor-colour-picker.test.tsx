// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { Editor } from '@tiptap/core';
import type { Editor as ReactEditor } from '@tiptap/react';
import { editorExtensions } from '../src/editor/extensions';
import { EDITOR_ATTRIBUTES } from '../src/editor/editor-props';
import { Toolbar } from '../src/editor/Toolbar';
import { ADMIN_CSS } from '../src/admin/css';
import { MAX_FONT_REM, MIN_FONT_REM, paletteClass } from '../src/render/palette';
import { renderPost } from '../src/render/publish';

/**
 * ⭐ Issue #149, the half I can see. ADR-0003 made any six-digit hex renderable;
 * this is the control that lets me choose one.
 *
 * ⛔ THE POINT IS NOT THAT AN INPUT EXISTS. It is that a colour chosen here
 * survives all the way to a published page — so the last test drives the real
 * renderer with the value the control produced and reads the class off the html.
 */

let root: Root | undefined;
let host: HTMLElement;
let editor: Editor;

function mount(): void {
  const element = document.createElement('div');
  document.body.appendChild(element);
  editor = new Editor({
    element,
    extensions: editorExtensions,
    content: '<p>hello</p>',
    editorProps: { attributes: { ...EDITOR_ATTRIBUTES } },
  });

  host = document.createElement('div');
  document.body.appendChild(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  act(() => {
    root = createRoot(host);
    root.render(<Toolbar editor={editor as unknown as ReactEditor} />);
  });
}

function field(label: string): HTMLInputElement {
  const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) throw new Error(`no input labelled ${label}`);
  return input;
}

function change(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** ⚠️ Selects the whole paragraph, so a mark has something to apply to. */
function selectAll(): void {
  act(() => {
    editor.commands.selectAll();
  });
}

/**
 * ⚠️ The toolbar reads the editor's state at RENDER time, and nothing here is
 * its parent. In the app `useEditor` re-renders this component on every
 * transaction (Editor.tsx), so this stands in for that — without it the two
 * tests below would be asserting that my test harness re-renders, not that the
 * control follows the document.
 */
function rerender(): void {
  act(() => {
    root?.render(<Toolbar editor={editor as unknown as ReactEditor} />);
  });
}

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  editor?.destroy();
  document.body.innerHTML = '';
});

describe('the colour wheel', () => {
  it('⛔ the control - both wheels are there, and so are the swatches', () => {
    mount();
    expect(field('Text colour: any colour').type).toBe('color');
    expect(field('Highlight: any colour').type).toBe('color');
    // ⚠️ The swatches stay. A wheel is a worse way to pick red for the ninth time.
    expect(host.querySelectorAll('button.sw').length).toBeGreaterThan(8);
  });

  /**
   * ⛔ THE FEATURE. A colour that is in no list is applied to the document.
   */
  it('⛔ applies a colour that is in no palette', () => {
    mount();
    selectAll();
    change(field('Text colour: any colour'), '#a3b7c1');

    /**
     * ⚠️ The ATTRIBUTE, not `getHTML()`. The DOM serialises `style` back as
     * `rgb(163, 183, 193)`, which is the browser's business — the document
     * stores JSON, and the attribute is what publish reads and what the class
     * is derived from.
     */
    expect(editor.getAttributes('textStyle').color).toBe('#a3b7c1');
    expect(editor.isActive('textStyle', { color: '#a3b7c1' })).toBe(true);
  });

  it('⛔ and the highlight wheel colours the highlight, not the text', () => {
    mount();
    selectAll();
    change(field('Highlight: any colour'), '#0f172a');

    expect(editor.isActive('highlight', { color: '#0f172a' })).toBe(true);
    expect(editor.isActive('textStyle', { color: '#0f172a' })).toBe(false);
  });

  /**
   * ⚠️ The wheel opens on the colour already applied. A picker that always
   * opened on grey would make "nudge this a little darker" impossible.
   */
  it('⚠️ opens on the colour that is already applied', () => {
    mount();
    selectAll();
    change(field('Text colour: any colour'), '#a3b7c1');
    rerender();
    expect(field('Text colour: any colour').value).toBe('#a3b7c1');
  });

  it('and clearing still works, which is what makes the wheel safe to try', () => {
    mount();
    selectAll();
    change(field('Text colour: any colour'), '#a3b7c1');

    const clear = host.querySelector<HTMLButtonElement>('button[aria-label="Text colour: none"]');
    act(() => clear?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    expect(editor.isActive('textStyle', { color: '#a3b7c1' })).toBe(false);
  });
});

describe('the size control', () => {
  it('⛔ the control - the presets and the rem box are both there', () => {
    mount();
    expect(host.querySelector('select[aria-label="Text size"]')).not.toBeNull();
    expect(field('Text size in rem').type).toBe('number');
  });

  /**
   * ⛔ ONE SOURCE for the bounds. The control must not offer a size publish
   * rejects, and the way to be sure is that both read the same constants.
   */
  it('⛔ its bounds are the ones publish validates against', () => {
    mount();
    const input = field('Text size in rem');
    expect(input.min).toBe(String(MIN_FONT_REM));
    expect(input.max).toBe(String(MAX_FONT_REM));

    // ⚠️ And those bounds are real: the renderer agrees about both ends.
    expect(paletteClass('fs', `${MIN_FONT_REM}rem`)).not.toBeNull();
    expect(paletteClass('fs', `${MAX_FONT_REM}rem`)).not.toBeNull();
    expect(paletteClass('fs', `${MAX_FONT_REM + 1}rem`)).toBeNull();
  });

  it('⛔ applies a size that is not one of the presets', () => {
    mount();
    selectAll();
    change(field('Text size in rem'), '1.35');

    expect(editor.getAttributes('textStyle').fontSize).toBe('1.35rem');
  });

  /**
   * ⛔ Out of range leaves the size alone rather than clamping it. Clamping
   * applies a size I did not ask for, silently.
   */
  it('⛔ ignores a size outside the bounds instead of clamping it', () => {
    mount();
    selectAll();
    change(field('Text size in rem'), '1.35');
    change(field('Text size in rem'), '99');

    expect(editor.getAttributes('textStyle').fontSize).toBe('1.35rem');
  });

  /**
   * ⚠️ The select must not claim nothing is applied while a custom size is. A
   * control lying about the state of the thing it controls is worse than no
   * control.
   */
  it('⚠️ the preset list shows the custom size rather than reading as unset', () => {
    mount();
    selectAll();
    change(field('Text size in rem'), '1.35');
    rerender();

    const select = host.querySelector<HTMLSelectElement>('select[aria-label="Text size"]');
    expect(select?.value).toBe('1.35rem');
  });
});

/**
 * ⭐ THE LAST STAGE. A colour picked in the toolbar, through the real publish
 * pipeline, to a class on the served html — the thing every intermediate
 * assertion above is only evidence for.
 */
describe('a colour picked here survives to the published page', () => {
  it('⭐ reaches the sanitised html as a class, with no style attribute', async () => {
    mount();
    selectAll();
    change(field('Text colour: any colour'), '#a3b7c1');
    change(field('Text size in rem'), '1.35');

    const rendered = await renderPost(editor.getJSON());

    expect(rendered.html).toContain('tc-a3b7c1');
    expect(rendered.html).toContain('fs-1-35rem');
    expect(rendered.html).not.toMatch(/\sstyle=/);
    expect(rendered.palette).toContainEqual({ kind: 'tc', value: '#a3b7c1' });
  });
});

describe('the wheel is visible next to the swatches', () => {
  /**
   * ⚠️ jsdom does no layout, so this cannot say it looks right. It can say the
   * size is declared — the wheel is a LABEL and the swatch size is on
   * `button.sw`, so without its own rule it collapses to nothing.
   */
  it('⚠️ declares its own size, because the swatch rule is for buttons', () => {
    const rule = ADMIN_CSS.match(/\.toolbar \.sw\.wheel \{([^}]*)\}/)?.[1] ?? '';
    expect(rule, 'no .toolbar .sw.wheel rule at all').not.toBe('');
    expect(rule).toMatch(/width:\s*1\.15rem/);
    expect(rule).toMatch(/height:\s*1\.15rem/);
  });
});
