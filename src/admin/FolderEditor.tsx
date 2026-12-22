'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { deleteFolderAction, saveFolderAction } from '@/app/(admin)/admin/(signed-in)/folders/actions';
import type { FolderForEdit } from '@/db/queries/folders';
import { folderPath } from '@/lib/taxonomy-slug';

type Member = FolderForEdit['posts'][number];

/**
 * ⭐ #218. Building a folder: what is in it, and in what order.
 *
 * ⛔ The order on screen IS what Save sends — the whole list, every time, and the
 * server rewrites positions from it. There is no second copy of the order here to
 * drift from the one being shown.
 *
 * ⚠️ Every post is offered, drafts included, with its status. A draft in a folder
 * is how I line up a series before it is finished; readers see only the published
 * ones, renumbered, and the badge is how I know which those are.
 *
 * Up and down buttons rather than drag: they work from a keyboard and on a phone,
 * and they are buttons a test can press.
 */
export function FolderEditor({ folder, allPosts }: { folder: FolderForEdit; allPosts: Member[] }) {
  const router = useRouter();
  const [name, setName] = useState(folder.name);
  const [description, setDescription] = useState(folder.description);
  const [members, setMembers] = useState<Member[]>(folder.posts);
  const [adding, setAdding] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();

  const inFolder = new Set(members.map((post) => post.id));
  const addable = allPosts.filter((post) => !inFolder.has(post.id));

  function move(index: number, by: -1 | 1) {
    const target = index + by;
    if (target < 0 || target >= members.length) return;
    const next = [...members];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setMembers(next);
    setMessage(null);
  }

  function remove(index: number) {
    setMembers(members.filter((_, i) => i !== index));
    setMessage(null);
  }

  function add() {
    const post = allPosts.find((p) => p.id === adding);
    if (!post) return;
    setMembers([...members, post]);
    setAdding('');
    setMessage(null);
  }

  function save() {
    setMessage(null);
    startTransition(async () => {
      const result = await saveFolderAction({
        id: folder.id,
        name,
        description,
        postIds: members.map((post) => post.id),
      });
      if (!result.ok) setMessage({ ok: false, text: result.error });
      else {
        setMessage({
          ok: true,
          text: result.purgeFailures.length
            ? `Saved — but the edge was not told: ${result.purgeFailures.join('; ')}`
            : 'Saved.',
        });
        router.refresh();
      }
    });
  }

  const published = members.filter((post) => post.status === 'published').length;

  return (
    <div className="foldereditor">
      <label htmlFor="folder-name">Name</label>
      <input id="folder-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />

      <label htmlFor="folder-description">Description</label>
      <textarea
        id="folder-description"
        value={description}
        maxLength={500}
        rows={2}
        onChange={(e) => setDescription(e.target.value)}
      />

      <p className="hint">
        <code>{folderPath(folder.slug)}</code> ·{' '}
        {published === 0
          ? 'no published post yet, so readers get a 404'
          : `${published} of ${members.length} visible to readers`}
      </p>

      <h2>In this order</h2>
      {members.length === 0 ? (
        <p className="empty">Nothing in it yet.</p>
      ) : (
        <ol className="foldermembers">
          {members.map((post, index) => (
            <li key={post.id}>
              {/* ⚠️ The number as TEXT: it is the position, the one fact this list exists to show. */}
              <span className="pos">{index + 1}</span>
              <span className="title">
                {post.title} <span className={`badge ${post.status}`}>{post.status}</span>
              </span>
              <span className="row">
                <button
                  type="button"
                  className="secondary"
                  disabled={pending || index === 0}
                  aria-label={`Move ${post.title} up`}
                  onClick={() => move(index, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={pending || index === members.length - 1}
                  aria-label={`Move ${post.title} down`}
                  onClick={() => move(index, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="linkish"
                  disabled={pending}
                  aria-label={`Remove ${post.title} from this folder`}
                  onClick={() => remove(index)}
                >
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}

      <div className="row addpost">
        <label htmlFor="folder-add" className="visually-hidden">
          Add a post
        </label>
        <select id="folder-add" value={adding} onChange={(e) => setAdding(e.target.value)}>
          <option value="">Add a post…</option>
          {addable.map((post) => (
            <option key={post.id} value={post.id}>
              {post.title}
              {post.status === 'published' ? '' : ` (${post.status})`}
            </option>
          ))}
        </select>
        <button type="button" className="secondary" disabled={pending || adding === ''} onClick={add}>
          Add to the end
        </button>
      </div>

      <div className="row">
        <button type="button" disabled={pending} onClick={save}>
          Save
        </button>
        <Link href="/admin/folders">Back to folders</Link>
      </div>
      {message && <p className={message.ok ? 'msg ok' : 'msg err'}>{message.text}</p>}

      <h2>Delete</h2>
      {!confirming ? (
        <button type="button" className="danger" disabled={pending} onClick={() => setConfirming(true)}>
          Delete this folder
        </button>
      ) : (
        <div className="confirm-delete" role="alertdialog" aria-label="Delete folder">
          <p>
            Delete <strong>{folder.name}</strong>? The posts in it are not touched — only the list goes, and{' '}
            <code>{folderPath(folder.slug)}</code> starts answering 404.
          </p>
          <span className="row">
            <button
              type="button"
              className="danger"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const result = await deleteFolderAction(folder.id);
                  if (!result.ok) setMessage({ ok: false, text: result.error });
                  else router.push('/admin/folders');
                })
              }
            >
              Yes, delete the folder
            </button>
            <button type="button" className="secondary" disabled={pending} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
