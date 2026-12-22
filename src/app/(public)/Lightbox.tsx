'use client';

import { WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { useEffect } from 'react';
import { largestCandidate } from '@/lib/largest-candidate';

/**
 * ⭐ #240. Click an image in a post and see it large, over the page.
 *
 * ⛔ The browser's own `<dialog>`, opened with showModal(). That one call is the
 * whole of the hard part: it traps focus inside, closes on Escape, draws the
 * backdrop and makes the rest of the page inert. A library would bring the same
 * behaviour written again, and a request to somewhere that is not this origin.
 *
 * ⛔ Built in the browser, as CopyCode is, so the published HTML stays readable
 * with JavaScript off — an image that does nothing when clicked is a fine image.
 * And only when the post HAS an image: a post with none gets no dialog at all.
 *
 * ⚠️ No style= anywhere. The public CSP is `style-src 'self'` and enforcing, so
 * an inline style here is a box in the wrong place, not a warning. Every rule is
 * in post.css.
 */
export function Lightbox({ locale = 'en' }: { locale?: Locale }) {
  useEffect(() => {
    const words = WORDS[locale].image;
    const images = Array.from(
      document.querySelectorAll<HTMLImageElement>('article.post figure.blogimage img'),
    );
    if (images.length === 0) return;

    const dialog = document.createElement('dialog');
    dialog.className = 'lightbox';
    dialog.setAttribute('aria-label', words.dialog);

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'lightbox-close';
    close.textContent = words.close;

    const large = document.createElement('img');
    large.className = 'lightbox-image';
    large.decoding = 'async';

    dialog.append(close, large);
    document.body.appendChild(dialog);

    // ⚠️ Focus goes back to the image I clicked, so a keyboard reader is not
    // dropped at the top of the page every time they look at a picture.
    let opener: HTMLImageElement | null = null;

    const open = (image: HTMLImageElement) => {
      opener = image;
      large.src = largestCandidate(image.getAttribute('srcset'), image.src);
      large.alt = image.alt;
      dialog.showModal();
      close.focus();
    };

    const onClose = () => opener?.focus();
    // ⚠️ The dialog fills the viewport, so a click anywhere that is not the image
    // or the button lands on the dialog itself — that is "click outside".
    const onDialogClick = (event: MouseEvent) => {
      if (event.target === dialog) dialog.close();
    };
    const onCloseClick = () => dialog.close();

    dialog.addEventListener('close', onClose);
    dialog.addEventListener('click', onDialogClick);
    close.addEventListener('click', onCloseClick);

    const cleanups = images.map((image) => {
      const onClick = () => open(image);
      const onKey = (event: KeyboardEvent) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open(image);
        }
      };
      image.classList.add('zoomable');
      image.tabIndex = 0;
      image.setAttribute('role', 'button');
      image.setAttribute('aria-label', words.open(image.alt));
      image.addEventListener('click', onClick);
      image.addEventListener('keydown', onKey);
      return () => {
        image.removeEventListener('click', onClick);
        image.removeEventListener('keydown', onKey);
        image.classList.remove('zoomable');
        image.removeAttribute('tabindex');
        image.removeAttribute('role');
        image.removeAttribute('aria-label');
      };
    });

    return () => {
      cleanups.forEach((fn) => fn());
      dialog.removeEventListener('close', onClose);
      dialog.removeEventListener('click', onDialogClick);
      close.removeEventListener('click', onCloseClick);
      dialog.remove();
    };
  }, [locale]);

  return null;
}
