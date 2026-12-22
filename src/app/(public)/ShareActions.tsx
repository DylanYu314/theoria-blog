'use client';

import { WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { useState, useSyncExternalStore } from 'react';

/**
 * ⭐ #286. The two share actions that need JavaScript: the system share sheet —
 * every app on a phone, Mastodon included, which has no single share url — and
 * copying the link.
 *
 * ⚠️ Neither renders until the browser says it can: a "Share…" button that does
 * nothing on a desktop browser without `navigator.share` is worse than no button.
 */
/** What the browser can do never changes while the page is open, so nothing to subscribe to. */
const never = () => () => undefined;

export function ShareActions({ url, title, locale = 'en' }: { url: string; title: string; locale?: Locale }) {
  const words = WORDS[locale].share;
  // ⚠️ false on the server, so the server's html and the first client render agree.
  const canShare = useSyncExternalStore(never, () => typeof navigator.share === 'function', () => false);
  const canCopy = useSyncExternalStore(never, () => typeof navigator.clipboard?.writeText === 'function', () => false);
  const [copied, setCopied] = useState(false);

  return (
    <>
      {canShare && (
        <button
          type="button"
          onClick={() => {
            // ⚠️ A cancelled share sheet rejects; that is the reader changing their mind.
            navigator.share({ title, url }).catch(() => undefined);
          }}
        >
          {words.more}
        </button>
      )}
      {canCopy && (
        <button
          type="button"
          onClick={() => {
            navigator.clipboard.writeText(url).then(
              () => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              },
              () => setCopied(false),
            );
          }}
        >
          {copied ? words.copied : words.copy}
        </button>
      )}
    </>
  );
}
