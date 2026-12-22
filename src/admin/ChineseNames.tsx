'use client';

import { useEffect, useState, useTransition } from 'react';
import { saveNamesAction } from '@/app/(admin)/admin/(signed-in)/posts/review-actions';
import type { NamedThing } from '@/db/queries/names';
import type { NamesResult } from '@/translate/names';

const LABEL = { tag: 'Tag', category: 'Category', folder: 'Folder' };
const same = (a: NamedThing, b: NamedThing) => a.name.trim() === b.name.trim() && a.description.trim() === b.description.trim();

/** ⭐ #369. The Chinese names of what this post is filed under. Saved on their own: they belong to every post, not to this one. */
export function ChineseNames({ names }: { names: NamedThing[] }) {
  const [now, setNow] = useState(names);
  const [saved, setSaved] = useState(names);
  const [result, setResult] = useState<NamesResult | null>(null);
  const [pending, startTransition] = useTransition();
  const changed = now.filter((thing, i) => !same(thing, saved[i]!));
  const missing = saved.filter((thing) => !thing.name.trim()).length;
  const dirty = changed.length > 0;

  useEffect(() => {
    if (!dirty) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [dirty]);

  if (names.length === 0) return null;
  const edit = (i: number, part: Partial<NamedThing>) => setNow((all) => all.map((thing, at) => (at === i ? { ...thing, ...part } : thing)));

  function save(event: React.FormEvent) {
    event.preventDefault();
    if (pending || !dirty) return;
    setResult(null);
    const sent = now;
    startTransition(async () => {
      let outcome: NamesResult;
      try {
        // ⛔ Only what I changed: sending the rest would undo a name given in another tab.
        outcome = await saveNamesAction(changed.map(({ kind, id, name, description }) => ({ kind, id, name, description })));
      } catch {
        outcome = { ok: false, error: 'no answer came back. It may have been saved all the same: reload to see' };
      }
      setResult(outcome);
      if (outcome.ok) setSaved(sent);
    });
  }

  return (
    <details className="names">
      <summary>
        Tags, category and folders in Chinese{missing > 0 && ` — ${missing} not named yet`}
        {dirty && ' · unsaved'}
      </summary>
      <form onSubmit={save}>
        <p className="hint">Used on every Chinese page, as soon as I save. Left empty, readers get the English name.</p>
        {now.map((thing, i) => (
          <div key={`${thing.kind}:${thing.id}`}>
            <label htmlFor={`zh-name-${i}`}>
              {LABEL[thing.kind]}: {thing.english}
            </label>
            <input id={`zh-name-${i}`} lang="zh-Hans" value={thing.name} onChange={(e) => edit(i, { name: e.target.value })} />
            {thing.kind === 'folder' && (thing.englishDescription || thing.description) && (
              <>
                <label htmlFor={`zh-about-${i}`}>Its description: {thing.englishDescription}</label>
                <input id={`zh-about-${i}`} lang="zh-Hans" value={thing.description} onChange={(e) => edit(i, { description: e.target.value })} />
              </>
            )}
          </div>
        ))}
        <div className="actions">
          <button type="submit" className="secondary" disabled={pending || !dirty}>
            {pending ? 'Working…' : 'Save the names'}
          </button>
        </div>
        {result?.ok === false && (
          <p className="msg err" role="alert">
            <strong>Not done.</strong> {result.error}
          </p>
        )}
        {result?.ok === true && !dirty && (
          <div className="msg ok" role="status">
            Names saved.
            {result.purgeFailures.length > 0 && <p>⚠️ The cache purge did not complete: {result.purgeFailures.join('; ')}. The edge may serve the old names for up to an hour.</p>}
          </div>
        )}
      </form>
    </details>
  );
}
