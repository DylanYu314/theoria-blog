'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  deletePostAction,
  restoreFromTrashAction,
  setPostStatusAction,
  trashPostAction,
} from '@/app/(admin)/admin/(signed-in)/posts/actions';
import type { PostStatus } from '@/db/queries/publish';

/**
 * ⭐ Issue #84. Measured on the 52-post list, two rows that sat directly above
 * one another:
 *
 *   PUBLISHED  Edit 224-251  View 260-294  Unpublish 303-373  Archive 383-436
 *   DRAFT      Edit 224-251  Archive 260-313
 *
 * ⛔ The second slot started at x=260 in BOTH. On a published row those pixels
 * are View - harmless. One row below they are Archive, the destructive one.
 *
 * ⚠️ Slot ORDER alone does not fix it. With variable-width contents, "Archive
 * is always fourth" still lands it at a different x on every row, because
 * "Unpublish" is wider than a placeholder. So the slots are FIXED-WIDTH grid
 * columns: the same pixels mean the same thing on every row of the list.
 *
 * ⭐ #144 adds a FIFTH slot. Archive and Delete are both destructive and they
 * are not the same kind of destructive - one is recoverable and one is not - so
 * they get their own columns rather than sharing one that changes meaning with
 * status. That sharing is the exact bug #84 was about, one level up.
 *
 * ⚠️ Delete is last, furthest from Edit, and behind an in-row confirmation that
 * names the post. A browser `confirm()` was not enough here: it is dismissible
 * by habit, and this is the one action with no way back.
 */

/** The slots, in order, on every row whatever its status. */
export const ACTION_SLOTS = ['edit', 'view', 'state', 'destructive', 'delete'] as const;
export type ActionSlot = (typeof ACTION_SLOTS)[number];

/** ⚠️ A span, so it is neither focusable nor clickable. A tab stop that does
 *  nothing is its own small trap. */
function Empty() {
  return (
    <span className="slot-empty" aria-hidden="true">
      —
    </span>
  );
}

export function PostRowActions({
  id,
  slug,
  status,
  trashed = false,
}: {
  id: string;
  slug: string;
  status: PostStatus;
  /** ⭐ #320. In Trash: Restore and Delete permanently are the only ways out. */
  trashed?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  function run(action: () => Promise<{ ok: boolean; error?: string }>, confirmText?: string) {
    if (confirmText && !confirm(confirmText)) return;
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (!result.ok) setError(result.error ?? 'that did not work');
      else router.refresh();
    });
  }

  function move(to: 'draft' | 'published' | 'archived', confirmText?: string) {
    if (confirmText && !confirm(confirmText)) return;
    setError(null);
    startTransition(async () => {
      const result = await setPostStatusAction(id, to);
      if (!result.ok) setError(result.error);
      else router.refresh();
    });
  }

  return (
    <div className="row actions">
      <span className="slot" data-slot="edit">
        <Link href={`/admin/posts/${id}/edit`}>Edit</Link>
      </span>

      <span className="slot" data-slot="view">
        {status === 'published' ? (
          <a href={`/posts/${slug}`}>View</a>
        ) : trashed ? (
          <Empty />
        ) : (
          // ⭐ #409. No public page to view, so mine. As safe a click as View.
          <Link href={`/admin/posts/${id}/read`}>Read</Link>
        )}
      </span>

      <span className="slot" data-slot="state">
        {trashed && (
          <button type="button" className="linkish" disabled={pending} onClick={() => run(() => restoreFromTrashAction(id))}>
            Restore as draft
          </button>
        )}
        {!trashed && status === 'published' && (
          <button
            type="button"
            className="linkish"
            disabled={pending}
            onClick={() =>
              move(
                'draft',
                'Unpublish this post? It stops being visible to readers, and the edge cache is purged.',
              )
            }
          >
            Unpublish
          </button>
        )}
        {!trashed && status === 'archived' && (
          <button type="button" className="linkish" disabled={pending} onClick={() => move('draft')}>
            Restore as draft
          </button>
        )}
        {!trashed && status !== 'published' && status !== 'archived' && <Empty />}
      </span>

      <span className="slot destructive" data-slot="destructive">
        {!trashed && status !== 'archived' ? (
          <button
            type="button"
            className="linkish danger"
            disabled={pending}
            onClick={() =>
              move(
                'archived',
                'Archive this post? It stops being visible to readers. Nothing is deleted and it can be restored.',
              )
            }
          >
            Archive
          </button>
        ) : (
          <Empty />
        )}
      </span>

      {/*
        ⭐ #320. Outside Trash, "Delete" is a move to Trash — off the site now, restorable
        for 30 days. Only inside Trash does the permanent delete, with its confirmation,
        exist at all: the irreversible button is one deliberate step further away.
      */}
      <span className="slot destructive" data-slot="delete">
        {trashed ? (
          <button
            type="button"
            className="linkish danger"
            disabled={pending}
            aria-expanded={confirming}
            onClick={() => setConfirming(true)}
          >
            Delete permanently
          </button>
        ) : (
          <button
            type="button"
            className="linkish danger"
            disabled={pending}
            onClick={() =>
              run(
                () => trashPostAction(id),
                'Move this post to Trash? It leaves the site now, and is deleted for good after 30 days unless you restore it.',
              )
            }
          >
            Move to Trash
          </button>
        )}
      </span>

      {/*
        ⛔ The confirmation names the post and says what cannot be undone, on a
        full-width line rather than in a dialog. A browser confirm() is
        dismissed by habit, and this is the one action here with no way back.
      */}
      {confirming && (
        <div className="confirm-delete" role="alertdialog" aria-label="Delete permanently">
          <p>
            Delete <strong>{slug}</strong> permanently? Its text, revisions and search entries all
            go, and the slug stays reserved so nothing can reuse the URL.{' '}
            <strong>This cannot be undone here.</strong>
          </p>
          <span className="row">
            <button
              type="button"
              className="danger"
              disabled={pending}
              onClick={() => {
                setError(null);
                startTransition(async () => {
                  const result = await deletePostAction(id);
                  if (!result.ok) setError(result.error);
                  else {
                    setConfirming(false);
                    router.refresh();
                  }
                });
              }}
            >
              Yes, delete permanently
            </button>
            <button
              type="button"
              className="secondary"
              disabled={pending}
              onClick={() => setConfirming(false)}
            >
              Cancel
            </button>
          </span>
        </div>
      )}

      {error && <span className="msg err inline">{error}</span>}
    </div>
  );
}
