import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/db/client';
import { requireAdmin, NotAuthorisedError } from '@/auth/requireAdmin';
import { listAdminFolders } from '@/db/queries/folders';
import { NewFolderForm } from '@/admin/NewFolderForm';

export const dynamic = 'force-dynamic';

/**
 * ⭐ #218. Every folder, whatever is in it — including the empty ones and the ones
 * of drafts that readers cannot see yet, because a folder I cannot see here is a
 * folder I cannot get back to (#66's lesson, for lists).
 */
export default async function FoldersPage() {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof NotAuthorisedError) notFound();
    throw error;
  }

  const folders = listAdminFolders(db());

  return (
    <main className="wide">
      <h1>Folders</h1>
      <p className="lede">Posts in an order I choose, read next, next, next.</p>

      {folders.length === 0 ? (
        <p className="empty">No folders yet.</p>
      ) : (
        <ul className="folderlist">
          {folders.map((folder) => (
            <li key={folder.id}>
              <Link href={`/admin/folders/${folder.id}`}>{folder.name}</Link>
              <span className="meta">
                {folder.postCount} {folder.postCount === 1 ? 'post' : 'posts'}
                {folder.postCount > 0 && ` · ${folder.publishedCount} published`}
              </span>
            </li>
          ))}
        </ul>
      )}

      <NewFolderForm />
    </main>
  );
}
