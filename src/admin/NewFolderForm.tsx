'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createFolderAction } from '@/app/(admin)/admin/(signed-in)/folders/actions';
import { folderPath, taxonomyName, taxonomySlug } from '@/lib/taxonomy-slug';

/**
 * ⭐ #218. Naming a folder, and seeing its url BEFORE it exists — the url is made
 * once and never moves (ADR-0004 D4), so this is the moment to get it right.
 */
export function NewFolderForm() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const slug = taxonomySlug(taxonomyName(name));

  return (
    <form
      className="newfolder"
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        startTransition(async () => {
          const result = await createFolderAction(name);
          if (!result.ok) setError(result.error);
          else router.push(`/admin/folders/${result.id}`);
        });
      }}
    >
      <label htmlFor="folder-name">New folder</label>
      <input
        id="folder-name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Start here"
        maxLength={80}
      />
      {name.trim() !== '' && (
        <p className={slug ? 'hint' : 'hint error'}>
          {slug ? (
            <>
              Its address will be <code>{folderPath(slug)}</code>, for good.
            </>
          ) : (
            'That has no letters or digits, so it cannot be a folder.'
          )}
        </p>
      )}
      <button type="submit" disabled={pending || !slug}>
        Create
      </button>
      {error && <p className="msg err">{error}</p>}
    </form>
  );
}
