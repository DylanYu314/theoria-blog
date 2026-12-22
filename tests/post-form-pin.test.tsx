// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';

/**
 * ⭐ Issue #212's other half: the control I actually click.
 *
 * ⛔ `.admin input` in ADMIN_CSS is `width: 100%` with padding, a border and a
 * margin, and it applies to EVERY input — so without an explicit reset the pin
 * checkbox renders as a full-width rounded box with a tick lost somewhere inside
 * it. That is not cosmetic: it is an unusable control that every unit test would
 * call present and correct.
 *
 * ⚠️ jsdom does no layout, so it cannot tell me the box LOOKS right. What it does
 * resolve is the cascade — proved in #201, where a test walks up from a panel to
 * the element it is positioned against — so it can tell me the reset reaches the
 * element, which is the half that was missing. *An allowlist needs a test that the
 * allowed thing SURVIVES, not that it is listed.*
 *
 * The server action is stubbed: this file is about the markup and the stylesheet,
 * and importing a 'use server' module into jsdom pulls in next/headers.
 */

vi.mock('@/app/(admin)/admin/(signed-in)/posts/actions', () => ({
  publishAction: vi.fn(async () => ({ ok: true, id: 'x', slug: 'x', status: 'draft', url: '/', purgeFailures: [] })),
}));

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  vi.restoreAllMocks();
});

async function mountForm(existing?: { pinned: boolean }) {
  const { ADMIN_CSS } = await import('../src/admin/css');
  const { PostForm } = await import('../src/editor/PostForm');

  const style = document.createElement('style');
  style.textContent = ADMIN_CSS;
  document.head.appendChild(style);

  // ⚠️ The .admin class is what every rule is scoped under. Without it the
  // stylesheet applies to nothing and every assertion below is vacuous, which is
  // why the control asserts a styled sibling.
  const host = document.createElement('div');
  host.className = 'admin';
  document.body.appendChild(host);

  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => {
    root = createRoot(host);
    root.render(
      <PostForm
        existing={
          existing === undefined
            ? undefined
            : {
                id: 'p1',
                slug: 'a-post',
                title: 'A post',
                summary: null,
                status: 'published' as const,
                pinned: existing.pinned,
                tags: [],
                category: '',
                doc: { type: 'doc', content: [{ type: 'paragraph' }] },
              }
        }
      />,
    );
  });
  return host;
}

const pinBox = (host: HTMLElement) => host.querySelector<HTMLInputElement>('#pinned');

describe('the pin checkbox (#212)', () => {
  it('⛔ is there, and is a checkbox with a label a person can read', async () => {
    const host = await mountForm();
    const box = pinBox(host);
    expect(box, 'no #pinned control in the form at all').not.toBeNull();
    expect(box!.type).toBe('checkbox');

    const label = host.querySelector<HTMLLabelElement>('label[for="pinned"]');
    expect(label, 'the checkbox has no label').not.toBeNull();
    expect(label!.textContent).toMatch(/pin/i);
  });

  /**
   * ⛔ THE ONE THAT WOULD HAVE CAUGHT WHAT I NEARLY SHIPPED. The generic input rule
   * is width:100%, and a checkbox inheriting it is the bug.
   */
  it('⛔ is not stretched to the full width by the generic input rule', async () => {
    const host = await mountForm();
    const box = pinBox(host)!;

    // ⭐ THE CONTROL: a sibling text input must still be 100%, or the stylesheet
    // never applied and "the checkbox is not 100%" is true of an unstyled page.
    const text = host.querySelector<HTMLInputElement>('#title')!;
    expect(getComputedStyle(text).width, 'ADMIN_CSS did not reach the form').toBe('100%');

    expect(getComputedStyle(box).width).not.toBe('100%');
    expect(getComputedStyle(box).width).toBe('auto');
  });

  /** ⛔ Both directions on the initial state, or it could be hard-coded either way. */
  it('⛔ reflects an existing post pin state, both ways', async () => {
    const pinnedHost = await mountForm({ pinned: true });
    expect(pinBox(pinnedHost)!.checked).toBe(true);

    act(() => root?.unmount());
    document.body.innerHTML = '';
    document.head.innerHTML = '';

    const plainHost = await mountForm({ pinned: false });
    expect(pinBox(plainHost)!.checked).toBe(false);
  });

  /** A new post starts unpinned — pinning everything by default would be wrong. */
  it('a new post starts unpinned', async () => {
    const host = await mountForm();
    expect(pinBox(host)!.checked).toBe(false);
  });
});
