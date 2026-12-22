'use client';

import { useRef, useState, useTransition } from 'react';
import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { bulkEditAction } from '@/app/(admin)/admin/(signed-in)/posts/bulk-actions';
import type { BulkOperation } from '@/app/(admin)/admin/(signed-in)/posts/bulk-actions';
import { CategoryChips, TagChips } from '@/editor/TaxonomyChips';
import type { TagRef } from '@/lib/taxonomy-slug';

const posts = (n: number) => `${n} ${n === 1 ? 'post' : 'posts'}`;

const OPERATIONS: [BulkOperation, string][] = [
  // ⚠️ First, and so the default: with the category first, ticking a post offered a live
  // "Clear the category" button before I had chosen anything.
  ['add-tags', 'Add tags'],
  ['remove-tags', 'Remove tags'],
  ['category', 'Set the category'],
  ['add-to-folder', 'Add to a folder'],
];

/**
 * ⭐ #306. Tick posts, change them together.
 *
 * ⚠️ The ticks live in the DOM, not in state: the rows are rendered by the server and passed
 * through as children, and what is ticked is READ from the list at the moment of sending. A
 * second copy in state could disagree with what I am looking at.
 *
 * The button says how many posts it will change, and what clearing a category does, because
 * this is the one place where a slip changes many published pages at once.
 */
export function BulkEdit({
  categories,
  tags,
  folders,
  children,
}: {
  categories: TagRef[];
  tags: TagRef[];
  folders: { id: string; name: string }[];
  children: ReactNode;
}) {
  const router = useRouter();
  const list = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  const [operation, setOperation] = useState<BulkOperation>('add-tags');
  const [value, setValue] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const boxes = () => [...(list.current?.querySelectorAll<HTMLInputElement>('input[name="post"]') ?? [])];
  const ticked = () => boxes().filter((box) => box.checked).map((box) => box.value);

  function tickAll(on: boolean) {
    for (const box of boxes()) box.checked = on;
    setCount(ticked().length);
    setMessage(null);
  }

  function apply() {
    setMessage(null);
    startTransition(async () => {
      let result;
      try {
        result = await bulkEditAction({ ids: ticked(), operation, value });
      } catch {
        // ⛔ A request that never came back is a rejection, not an `ok: false`.
        setMessage({ ok: false, text: 'the server did not answer — reload the page to see what changed' });
        return;
      }
      if (!result.ok) {
        setMessage({ ok: false, text: result.error });
        return;
      }
      // ⚠️ Unticked once done, so a second click cannot repeat this on posts I have forgotten.
      tickAll(false);
      setValue('');
      setMessage({
        ok: true,
        text:
          `${posts(result.changed)} changed` +
          (result.unchanged > 0 ? `, ${result.unchanged} already like that` : '') +
          '.' +
          (result.purgeFailures.length > 0
            ? ` ⚠️ The edge was not told, so readers may see the old lists for up to an hour: ${result.purgeFailures.join('; ')}`
            : ''),
      });
      router.refresh();
    });
  }

  const clearing = operation === 'category' && value.trim() === '';
  const ready = count > 0 && (value.trim() !== '' || clearing);

  return (
    <>
      <div className="bulkbar" role="group" aria-label="Change several posts">
        <div className="row">
          <span aria-live="polite">{count === 0 ? 'Tick posts to change them together.' : `${posts(count)} ticked.`}</span>
          <button type="button" className="linkish" onClick={() => tickAll(true)}>
            Tick all shown
          </button>
          {count > 0 && (
            <button type="button" className="linkish" onClick={() => tickAll(false)}>
              Untick
            </button>
          )}
        </div>
        {count > 0 && (
          <>
            <div className="row">
              <select
                aria-label="What to change"
                value={operation}
                onChange={(event) => {
                  setOperation(event.target.value as BulkOperation);
                  setValue('');
                }}
              >
                {OPERATIONS.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              {operation === 'add-to-folder' ? (
                <select aria-label="Folder to add to" value={value} onChange={(event) => setValue(event.target.value)}>
                  <option value="">Which folder?</option>
                  {folders.map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folder.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  aria-label={operation === 'category' ? 'New category' : 'Which tags'}
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  placeholder={operation === 'category' ? 'Empty clears it' : 'Comma-separated'}
                  autoComplete="off"
                />
              )}
              <button type="button" disabled={pending || !ready} onClick={apply}>
                {pending ? 'Working…' : clearing ? `Clear the category of ${posts(count)}` : `Change ${posts(count)}`}
              </button>
            </div>
            {operation === 'category' && <CategoryChips text={value} known={categories} onChange={setValue} />}
            {(operation === 'add-tags' || operation === 'remove-tags') && <TagChips text={value} known={tags} onChange={setValue} />}
          </>
        )}
        {message && (
          <div className={message.ok ? 'msg ok' : 'msg err'} role={message.ok ? 'status' : 'alert'}>
            {message.text}
          </div>
        )}
      </div>
      <div ref={list} onChange={() => { setCount(ticked().length); setMessage(null); }}>
        {children}
      </div>
    </>
  );
}
