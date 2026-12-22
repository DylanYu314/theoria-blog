// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { Lightbox } from '../src/app/(public)/Lightbox';
import { largestCandidate } from '../src/lib/largest-candidate';
import { renderPost } from '../src/render/publish';
import { DEFAULT_MEDIA_HOST } from '../src/media/host';

/**
 * ⭐ #240. The lightbox #114 handed to #112, which shipped without it.
 *
 * ⛔ WHAT jsdom CANNOT SHOW. It has no showModal (measured: jsdom 30.0.1), so the
 * focus trap, Escape, the backdrop and whether anything is VISIBLE do not exist
 * here. Those were measured in Chromium against `next start`. This file proves
 * the wiring, over the html publish really produces — never a figure I typed.
 */

const SRC = `https://${DEFAULT_MEDIA_HOST}/posts/2026/09/01ABCDEFGHJKMNPQRSTVWXYZ01.png`;

const withImage = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Before the picture.' }] },
    {
      type: 'blogImage',
      attrs: { src: SRC, alt: 'A photograph', caption: 'The caption', width: 1600, height: 1000, size: 'full' },
    },
  ],
};
const withoutImage = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Only words.' }] }],
};

/**
 * ⚠️ A stand-in for the one method jsdom lacks, so the wiring can be driven.
 * It only sets `open` — it is NOT the browser's behaviour, which is why nothing
 * below asserts on focus trapping or Escape.
 */
function standInShowModal(): void {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

let root: Root | undefined;

async function mountPost(doc: unknown): Promise<void> {
  const { html } = await renderPost(doc);
  document.body.innerHTML = `<article class="post">${html}</article><div id="host"></div>`;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  act(() => {
    root = createRoot(document.getElementById('host')!);
    root.render(<Lightbox />);
  });
}

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
});

describe('the stand-in — the control for everything that opens', () => {
  /** ⛔ A stub that does not bite measures nothing (2026-09-19). */
  it('opens and closes a dialog, and fires close', () => {
    standInShowModal();
    const dialog = document.createElement('dialog');
    let closed = 0;
    dialog.addEventListener('close', () => closed++);
    dialog.showModal();
    expect(dialog.open).toBe(true);
    dialog.close();
    expect(dialog.open).toBe(false);
    expect(closed).toBe(1);
  });
});

describe('a post with an image', () => {
  it('makes the published image a keyboard-reachable button', async () => {
    await mountPost(withImage);
    const image = document.querySelector<HTMLImageElement>('figure.blogimage img')!;
    expect(image.getAttribute('role')).toBe('button');
    expect(image.tabIndex).toBe(0);
    expect(image.getAttribute('aria-label')).toBe('Enlarge image: A photograph');
    expect(image.classList.contains('zoomable')).toBe(true);
  });

  it('opens on a click, at the 1600 variant rather than the original', async () => {
    standInShowModal();
    await mountPost(withImage);
    const dialog = document.querySelector<HTMLDialogElement>('dialog.lightbox')!;
    expect(dialog.open).toBe(false);

    act(() => document.querySelector<HTMLImageElement>('figure.blogimage img')!.click());

    expect(dialog.open).toBe(true);
    const large = dialog.querySelector<HTMLImageElement>('img.lightbox-image')!;
    expect(large.src).toBe(SRC.replace(/\.png$/, '-1600.webp'));
    expect(large.alt).toBe('A photograph');
  });

  it.each(['Enter', ' '])('opens on %j from the keyboard', async (key) => {
    standInShowModal();
    await mountPost(withImage);
    const image = document.querySelector<HTMLImageElement>('figure.blogimage img')!;
    act(() => {
      image.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
    expect(document.querySelector<HTMLDialogElement>('dialog.lightbox')!.open).toBe(true);
  });

  /** ⛔ Both directions: some other key must NOT open it. */
  it('does not open on any other key', async () => {
    standInShowModal();
    await mountPost(withImage);
    const image = document.querySelector<HTMLImageElement>('figure.blogimage img')!;
    act(() => {
      image.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    });
    expect(document.querySelector<HTMLDialogElement>('dialog.lightbox')!.open).toBe(false);
  });

  it('closes from its button, and focus goes back to the image', async () => {
    standInShowModal();
    await mountPost(withImage);
    const image = document.querySelector<HTMLImageElement>('figure.blogimage img')!;
    const dialog = document.querySelector<HTMLDialogElement>('dialog.lightbox')!;
    act(() => image.click());
    expect(document.activeElement).toBe(dialog.querySelector('button.lightbox-close'));

    act(() => dialog.querySelector<HTMLButtonElement>('button.lightbox-close')!.click());

    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(image);
  });

  /** ⛔ A click on the IMAGE inside the dialog is not a click outside. */
  it('closes on a click outside the image, and NOT on one on it', async () => {
    standInShowModal();
    await mountPost(withImage);
    const dialog = document.querySelector<HTMLDialogElement>('dialog.lightbox')!;
    act(() => document.querySelector<HTMLImageElement>('figure.blogimage img')!.click());

    act(() => dialog.querySelector<HTMLImageElement>('img.lightbox-image')!.click());
    expect(dialog.open).toBe(true);

    act(() => dialog.click());
    expect(dialog.open).toBe(false);
  });

  it('leaves nothing behind when the page goes away', async () => {
    await mountPost(withImage);
    act(() => root?.unmount());
    root = undefined;
    expect(document.querySelector('dialog')).toBeNull();
    expect(document.querySelector('figure.blogimage img')!.hasAttribute('role')).toBe(false);
  });
});

describe('a post with no image', () => {
  /**
   * ⛔ #112 wrote this control down. And its pair, in the same describe as the
   * one above: the check can see an image when there is one.
   */
  it('gets no dialog at all', async () => {
    await mountPost(withoutImage);
    expect(document.querySelector('article.post')!.textContent).toContain('Only words.');
    expect(document.querySelector('dialog')).toBeNull();
  });

  it('control: the same mount over a post WITH an image does create one', async () => {
    await mountPost(withImage);
    expect(document.querySelectorAll('dialog.lightbox')).toHaveLength(1);
  });
});

describe('largestCandidate', () => {
  const live =
    'https://img.yoursite.example/a-400.webp 400w, https://img.yoursite.example/a-800.webp 800w, ' +
    'https://img.yoursite.example/a-1200.webp 1200w, https://img.yoursite.example/a-1600.webp 1600w';

  it('picks the widest candidate — out of order too, so it cannot just take the last', () => {
    expect(largestCandidate(live, 'x')).toBe('https://img.yoursite.example/a-1600.webp');
    expect(largestCandidate('b-1600.webp 1600w, b-400.webp 400w', 'x')).toBe('b-1600.webp');
  });

  it.each([null, '', 'nonsense', 'a.webp 2x'])('falls back to the src for %j', (srcset) => {
    expect(largestCandidate(srcset, 'the-src.png')).toBe('the-src.png');
  });
});
