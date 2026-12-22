'use client';

import { useState } from 'react';
import { createPreviewLinkAction, revokePreviewLinkAction } from '@/app/(admin)/admin/(signed-in)/posts/preview-actions';
import type { PreviewLinkRow } from '@/db/queries/preview-links';

/**
 * ⭐ #319. Preview links for one post: make one, copy it, see which still work, revoke.
 *
 * ⚠️ A new link's url is shown ONCE — the server keeps only its hash — so the panel
 * says so beside it. The list shows only what is stored: when each was made and when
 * it stops working.
 */
const when = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function PreviewLinks({ postId, initial }: { postId: string; initial: PreviewLinkRow[] }) {
  const [links, setLinks] = useState(initial);
  const [fresh, setFresh] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function run<T extends { ok: boolean }>(action: () => Promise<T>, onOk: (result: T) => void) {
    setPending(true);
    setError(null);
    try {
      const result = await action();
      if (result.ok) onOk(result);
      else setError((result as unknown as { error: string }).error);
    } catch {
      setError('the server did not answer');
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="previewlinks" aria-labelledby="previewlinks-heading">
      <h2 id="previewlinks-heading">Preview links</h2>
      <p className="hint">
        A link anyone can open to read this post as it was last saved — published or not. Not indexed, not counted,
        and it stops working after 7 days or when revoked.
      </p>
      <button
        type="button"
        className="secondary"
        disabled={pending}
        onClick={() =>
          void run(
            () => createPreviewLinkAction(postId),
            (result) => {
              if (!result.ok) return;
              setFresh(result.url);
              setLinks(result.links);
            },
          )
        }
      >
        Make a preview link
      </button>
      {fresh && (
        <p className="freshlink">
          <input readOnly value={fresh} aria-label="The new preview link" onFocus={(e) => e.currentTarget.select()} />
          <span className="hint">Copy it now — it is not shown again.</span>
        </p>
      )}
      {error && (
        <p className="msg err" role="alert">
          {error}
        </p>
      )}
      {links.length > 0 ? (
        <ul className="links">
          {links.map((link) => (
            <li key={link.id}>
              made {when(link.createdAt)} · works until {when(link.expiresAt)}{' '}
              <button
                type="button"
                className="danger"
                disabled={pending}
                onClick={() =>
                  void run(
                    () => revokePreviewLinkAction(postId, link.id),
                    (result) => {
                      if (result.ok) setLinks(result.links);
                    },
                  )
                }
              >
                Revoke
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">No working links.</p>
      )}
    </section>
  );
}
