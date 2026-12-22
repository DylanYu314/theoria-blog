'use client';

import { useEffect } from 'react';

/**
 * ⭐ #289, §2.8. Counts a view once the post has been VISIBLE for 3 seconds — a tab
 * opened and never looked at is not a reader.
 *
 * ⛔ No cookie and no storage: nothing is written in the browser. And because it is
 * JavaScript run by the page, a crawler that does not run scripts never counts, which
 * is the strongest bot filter there is and costs nothing.
 */
export const VISIBLE_MS = 3000;

export function ViewBeacon({ slug }: { slug: string }) {
  useEffect(() => {
    let sent = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const send = () => {
      if (sent) return;
      sent = true;
      const body = JSON.stringify({ slug, referrer: document.referrer || null });
      if (!navigator.sendBeacon?.('/api/v', new Blob([body], { type: 'application/json' }))) {
        void fetch('/api/v', { method: 'POST', body, keepalive: true, headers: { 'content-type': 'application/json' } }).catch(() => undefined);
      }
    };
    const arm = () => {
      clearTimeout(timer);
      if (!sent && document.visibilityState === 'visible') timer = setTimeout(send, VISIBLE_MS);
    };

    arm();
    document.addEventListener('visibilitychange', arm);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', arm);
    };
  }, [slug]);

  return null;
}
