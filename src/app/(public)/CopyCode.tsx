'use client';

import { WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { useEffect } from 'react';

/**
 * Adds a copy button to every code block (#114).
 *
 * ⛔ The buttons are created here rather than at publish, because the published
 * HTML must stay something a reader with JavaScript disabled can read. A button
 * baked into the HTML that does nothing without JS is worse than no button.
 *
 * ⚠️ It copies `textContent`, not innerHTML - Shiki wraps every token in a
 * <span class="sk-…">, and copying the markup would paste a wall of spans.
 */
export function CopyCode({ locale = 'en' }: { locale?: Locale }) {
  useEffect(() => {
    const words = WORDS[locale].code;
    const blocks = Array.from(document.querySelectorAll<HTMLPreElement>('article.post pre'));

    const cleanups = blocks.map((pre) => {
      if (pre.querySelector('.copy')) return () => {};

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'copy';
      button.textContent = words.copy;
      button.setAttribute('aria-label', words.label);

      const onClick = () => {
        const code = pre.querySelector('code');
        const text = code?.textContent ?? '';
        void navigator.clipboard.writeText(text).then(
          () => {
            button.textContent = words.copied;
            window.setTimeout(() => (button.textContent = words.copy), 1500);
          },
          () => {
            // ⚠️ Clipboard access can be refused. Saying so beats a button that
            // silently does nothing, which reads as a broken page.
            button.textContent = words.refused;
            window.setTimeout(() => (button.textContent = words.copy), 2500);
          },
        );
      };

      button.addEventListener('click', onClick);
      pre.appendChild(button);
      return () => {
        button.removeEventListener('click', onClick);
        button.remove();
      };
    });

    return () => cleanups.forEach((fn) => fn());
  }, [locale]);

  return null;
}
