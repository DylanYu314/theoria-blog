// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { Editor } from '@tiptap/core';
import type { Editor as ReactEditor } from '@tiptap/react';
import { editorExtensions } from '../src/editor/extensions';
import { EDITOR_ATTRIBUTES } from '../src/editor/editor-props';
import { Toolbar } from '../src/editor/Toolbar';

/**
 * ⭐ Issue #185. The emoji panel had 1,914 emoji and one way in — typing a name.
 * Browsing is how I actually look for one, and the groups were in the generated
 * data all along without ever being shown.
 *
 * ⛔ THE MOUNTED PANEL, not the bucketing function. `emojiCategories` is unit
 * tested in editor-emoji.test.ts; what nothing covered is whether picking a tab
 * CHANGES WHAT IS ON THE SCREEN — which is the entire feature, and it crosses a
 * dynamic import on the way.
 */

let root: Root | undefined;
let host: HTMLElement;

function mountToolbar(): void {
  const element = document.createElement('div');
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: editorExtensions,
    content: '<p></p>',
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

/** ⚠️ The panel's buttons act on mousedown, not click — they must not steal focus. */
async function press(label: string): Promise<void> {
  const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!button) throw new Error(`no button labelled ${label}`);
  await act(async () => {
    button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
}

async function type(text: string): Promise<void> {
  const input = host.querySelector<HTMLInputElement>('#emoji-search');
  if (!input) throw new Error('no search box');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setter?.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function offers(label: string): boolean {
  return host.querySelector(`button[aria-label="Insert ${label}"]`) !== null;
}

/**
 * ⚠️ The dataset arrives through a dynamic import, so the tabs enable a tick
 * later.
 *
 * ⛔ `vi.waitFor` INSIDE `act` does not work here and the reason is worth
 * keeping: a state update made during an `act` block is not committed until that
 * block exits, so the poll kept re-reading a tab React had not re-rendered yet
 * and timed out against a panel that was working. Each flush has to leave `act`.
 */
async function settle(): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    const tab = host.querySelector<HTMLButtonElement>('button[aria-label="Category: Food & Drink"]');
    if (tab && !tab.disabled) return;
  }
  throw new Error('the dataset never arrived, so nothing below would mean anything');
}

async function openPanel(): Promise<void> {
  mountToolbar();
  await press('Emoji');
  await settle();
}

/**
 * ⚠️ Imported once here so the panel's own dynamic import resolves from the
 * module cache. The first transform of the 118 KB file took over a second, which
 * failed whichever test happened to run first and passed the rest — a timing
 * artefact saying nothing about the feature. That the dataset is NOT in the
 * first paint is asserted in editor-emoji.test.ts, where it belongs.
 */
beforeAll(async () => {
  await import('../src/editor/emoji-data');
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
});

describe('browsing the emoji panel by category (#185)', () => {
  /**
   * ⛔ The control. Every assertion below is about what a tab changes, and all of
   * them would pass vacuously against a panel that never opened.
   */
  it('⛔ the control - the panel opens, with tabs and the curated set', async () => {
    await openPanel();
    const tabs = host.querySelector<HTMLElement>('[aria-label="Emoji category"]');

    expect(tabs).not.toBeNull();
    /**
     * ⚠️ Rendered is not the same as SHOWN, and this is the half a test in jsdom
     * can hold: `hidden` is an attribute, so it is catchable — I found that out
     * by adding one and watching all 36 tests stay green. Invisibility via CSS
     * is not catchable here at all, because jsdom does no layout; that the row
     * has rules of its own is asserted in editor-canvas.test.ts.
     */
    expect(tabs?.hidden).toBe(false);
    expect(tabs?.querySelectorAll('button').length).toBeGreaterThan(5);
    expect(host.textContent).toContain('Notes');
    expect(offers('⭐')).toBe(true);
  });

  it('⚠️ and before it is opened there are no tabs at all', async () => {
    mountToolbar();
    expect(host.querySelector('[aria-label="Emoji category"]')).toBeNull();
  });

  /**
   * ⛔ THE FEATURE: picking a tab changes what is shown. Asserting the tab
   * exists, or that the grid is non-empty, would pass against nine tabs all
   * showing the same thing.
   */
  it('⛔ picking a category shows that category, and not another one', async () => {
    await openPanel();
    await press('Category: Food & Drink');

    expect(offers('hamburger')).toBe(true);
    expect(offers('dog face')).toBe(false);
    expect(offers('grinning face')).toBe(false);
  });

  it('⛔ and picking a different one swaps the emoji over', async () => {
    await openPanel();
    await press('Category: Food & Drink');
    expect(offers('hamburger')).toBe(true);

    await press('Category: Animals & Nature');
    expect(offers('dog face')).toBe(true);
    expect(offers('hamburger')).toBe(false);
  });

  /**
   * ⚠️ Search spans EVERYTHING, the way a phone keyboard does. A search filtered
   * to the open tab would look like an emoji that does not exist.
   */
  it('⚠️ searching looks past the selected category', async () => {
    await openPanel();
    await press('Category: Food & Drink');
    expect(offers('dog face')).toBe(false);

    await type('dog face');
    expect(offers('dog face')).toBe(true);
  });

  it('and clearing the search puts the category back', async () => {
    await openPanel();
    await press('Category: Food & Drink');
    await type('dog face');
    expect(offers('hamburger')).toBe(false);

    await type('');
    expect(offers('hamburger')).toBe(true);
    expect(offers('dog face')).toBe(false);
  });

  /**
   * ⭐ The curated first screen is still reachable, and is still what the panel
   * opens on — it needs no dataset, and nine openings in ten want ⭐ or ⚠️.
   */
  it('⭐ the starred quick set is the first screen and can be returned to', async () => {
    await openPanel();
    await press('Category: Symbols');
    expect(host.textContent).not.toContain('Notes');

    await press('Category: the ones I reach for');
    expect(host.textContent).toContain('Notes');
    expect(offers('⛔')).toBe(true);
  });
});
