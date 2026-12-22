import { notFound } from 'next/navigation';
import { db } from '@/db/client';
import { requireAdmin, NotAuthorisedError } from '@/auth/requireAdmin';
import { getFolderForEdit } from '@/db/queries/folders';
import { listAllPosts } from '@/db/queries/posts';
import { FolderEditor } from '@/admin/FolderEditor';

export const dynamic = 'force-dynamic';

/** ⭐ #218. One folder: its name, and what is in it in what order. */
export default async function EditFolderPage({ params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof NotAuthorisedError) notFound();
    throw error;
  }

  const { id } = await params;
  const folder = getFolderForEdit(db(), id);
  if (!folder) notFound();

  // ⭐ #320. A trashed post is not offered: putting it in a folder would be filing rubbish.
  const allPosts = listAllPosts(db())
    .filter((post) => post.trashedAt === null)
    .map(({ id: postId, slug, title, status }) => ({ id: postId, slug, title, status }))
    .sort((a, b) => a.title.localeCompare(b.title));

  return (
    <main className="wide">
      <h1>Edit folder</h1>
      <FolderEditor folder={folder} allPosts={allPosts} />
    </main>
  );
}
