'use client';

import { WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { useEffect, useState } from 'react';

/**
 * ⭐ #290. The like button, and its count.
 *
 * ⛔ The count is FETCHED, never in the page's html: the post is edge-cached for an hour,
 * so a count baked into it would be up to an hour old and every like would need a purge.
 * `/api/like` answers no-store.
 *
 * ⚠️ Nothing renders until the count has arrived — the server's html has no button, so a
 * reader without JavaScript sees nothing rather than a button that does nothing. And a
 * like is shown only once the server has ACCEPTED it, never optimistically.
 *
 * No cookie and no storage: whether I have liked it comes back from the server, which
 * recognises the same browser on the same network for the rest of the 30-day epoch.
 */

interface State {
  count: number;
  liked: boolean;
}

export function LikeButton({ slug, locale = 'en' }: { slug: string; locale?: Locale }) {
  const words = WORDS[locale].like;
  const [state, setState] = useState<State | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/like?slug=${encodeURIComponent(slug)}`, { cache: 'no-store' })
      .then((response) => (response.ok ? (response.json() as Promise<State>) : null))
      .then((body) => {
        if (!cancelled && body) setState({ count: body.count, liked: body.liked });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [slug]);

  if (!state) return null;

  const like = async () => {
    setPending(true);
    setFailed(false);
    try {
      const response = await fetch('/api/like', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slug }),
      });
      if (!response.ok) throw new Error(String(response.status));
      const body = (await response.json()) as State;
      setState({ count: body.count, liked: body.liked });
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="like">
      <button type="button" aria-pressed={state.liked} disabled={state.liked || pending} onClick={() => void like()}>
        {state.liked ? words.liked : words.like}
      </button>
      <span className="like-count" aria-label={words.count(state.count)}>
        {state.count}
      </span>
      {failed && (
        <span className="like-error" role="status">
          {words.failed}
        </span>
      )}
    </div>
  );
}
