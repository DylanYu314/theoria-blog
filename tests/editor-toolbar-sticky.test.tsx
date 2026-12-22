// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';

/**
 * ⭐ Issue #213. Every formatting control lives in one bar at the top of the shell,
 * the canvas grows with the post, and the page scrolls — so two screens into a long
 * post, bolding a word means scrolling up, clicking, and scrolling back to find my
 * place.
 *
 * ⛔ THE TRAP, and it is why this file exists rather than a one-line CSS change:
 * `.editor-shell` had `overflow: hidden` for its rounded corners, and
 * `overflow: hidden` makes an element a SCROLL CONTAINER. A `position: sticky`
 * child sticks inside its nearest scrolling ancestor — so the toolbar would have
 * stuck to a box that never scrolls, and absolutely nothing would have appeared to
 * happen. No error, no warning, a declaration that reads as correct.
 *
 * ⚠️ jsdom does no layout, so nothing here can tell me the bar actually sticks.
 * What jsdom DOES resolve is the cascade — proved in #201 — so it can tell me the
 * one thing that silently prevents it: whether any ancestor between the toolbar and
 * the page is a scroll container. That is the honest half, and the other half is my
 * own eyes on a long post at a narrow window.
 */

vi.mock('@/app/(admin)/admin/(signed-in)/posts/actions', () => ({
  publishAction: vi.fn(async () => ({
    ok: true, id: 'x', slug: 'x', status: 'draft', url: '/', purgeFailures: [],
  })),
}));

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  vi.restoreAllMocks();
});

/** The real form, the real editor shell, the real stylesheet. */
async function mountEditor(): Promise<HTMLElement> {
  const { ADMIN_CSS } = await import('../src/admin/css');
  const { PostForm } = await import('../src/editor/PostForm');

  const style = document.createElement('style');
  style.textContent = ADMIN_CSS;
  document.head.appendChild(style);

  const host = document.createElement('div');
  host.className = 'admin';
  document.body.appendChild(host);

  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => {
    root = createRoot(host);
    root.render(<PostForm />);
  });
  return host;
}

/** Waits for tiptap to replace the "Loading the editor…" shell with the real one. */
async function settle(host: HTMLElement): Promise<HTMLElement> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const bar = host.querySelector<HTMLElement>('.toolbar');
    if (bar) return bar;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error('the toolbar never rendered');
}

describe('the toolbar floats on a long post (#213)', () => {
  it('⛔ is sticky to the top of the page', async () => {
    const host = await mountEditor();
    const bar = await settle(host);

    const style = getComputedStyle(bar);
    // ⭐ The control first: the stylesheet has to have reached this element, or
    // every reading below is of an unstyled box.
    expect(style.backgroundColor, 'ADMIN_CSS did not reach the toolbar').not.toBe('');
    expect(style.position).toBe('sticky');
    expect(style.top).toBe('0px');
  });

  /**
   * ⛔ THE ONE THAT CATCHES THE SILENT FAILURE. An `overflow: hidden` anywhere
   * between the toolbar and the page turns sticky into a no-op, and the shell had
   * exactly that.
   */
  it('⛔ has no scroll-container ancestor to be trapped inside', async () => {
    const host = await mountEditor();
    const bar = await settle(host);

    const trapped: string[] = [];
    let parent = bar.parentElement;
    while (parent && parent !== document.body) {
      const overflow = getComputedStyle(parent).overflow;
      // `visible` and `clip` do not create a scroll container; the rest do.
      if (overflow !== '' && overflow !== 'visible' && overflow !== 'clip') {
        trapped.push(`${parent.className || parent.tagName}: overflow=${overflow}`);
      }
      parent = parent.parentElement;
    }

    expect(
      trapped,
      `sticky is silently disabled by these ancestors:\n  ${trapped.join('\n  ')}`,
    ).toEqual([]);
  });

  /**
   * ⛔ BOTH DIRECTIONS on the corners. `overflow: hidden` was doing real work — it
   * clipped the children to the shell's rounded border — so removing it without
   * moving the radii leaves square corners inside a rounded outline. That is a
   * visual regression no other assertion here would notice.
   *
   * ⚠️ Read off the SHORTHAND, and that is a jsdom limitation I measured rather
   * than worked around blind: jsdom does not expand `border-radius` into the corner
   * longhands at all. `border-radius: 10px` reports `borderTopLeftRadius` as `0`.
   * So an assertion on the longhand could only ever FAIL here, whatever the CSS
   * said — it is not a wrong-reason pass, it is a reading that is never available.
   * The shorthand it does resolve, from the real stylesheet on the real element.
   */
  it('⛔ the rounded corners moved to the children that now own them', async () => {
    const host = await mountEditor();
    const bar = await settle(host);
    const canvas = host.querySelector<HTMLElement>('.prose');
    expect(canvas, 'no .prose canvas rendered').not.toBeNull();

    /** top-left, top-right, bottom-right, bottom-left — CSS shorthand order. */
    function corners(el: HTMLElement): [number, number, number, number] {
      const raw = getComputedStyle(el).borderRadius.trim();
      const parts = raw.split(/\s+/).map((v) => parseFloat(v) || 0);
      const [a, b = a, c = a, d = b] = parts;
      return [a ?? 0, b ?? 0, c ?? 0, d ?? 0];
    }

    // ⭐ The control: the shell itself must still declare a radius, or "the
    // children own the corners" is true of a box with no corners anywhere.
    const shell = bar.parentElement!;
    expect(shell.className, 'the toolbar is not inside the editor shell').toContain('editor-shell');
    expect(corners(shell)[0], 'the shell lost its radius entirely').toBeGreaterThan(0);

    // The toolbar rounds its TOP edge and leaves the bottom square, so it meets
    // the canvas flush.
    const [barTopLeft, , , barBottomLeft] = corners(bar);
    expect(barTopLeft, 'the toolbar does not round its top-left corner').toBeGreaterThan(0);
    expect(barBottomLeft, 'the toolbar rounds its bottom edge and detaches from the canvas').toBe(0);

    // And the canvas rounds its BOTTOM edge only.
    const [canvasTopLeft, , canvasBottomRight] = corners(canvas!);
    expect(canvasBottomRight, 'the canvas does not round its bottom corners').toBeGreaterThan(0);
    expect(canvasTopLeft, 'the canvas rounds its top edge and detaches from the toolbar').toBe(0);
  });
});
