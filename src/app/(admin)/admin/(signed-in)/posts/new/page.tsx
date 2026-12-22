import { notFound } from 'next/navigation';
import { requireAdmin, NotAuthorisedError } from '@/auth/requireAdmin';
import { PostForm } from '@/editor/PostForm';
import { db } from '@/db/client';
import { listTagSuggestions } from '@/db/queries/tags';
import { listCategorySuggestions } from '@/db/queries/categories';

export const dynamic = 'force-dynamic';

/**
 * ⭐ Click Publish → live. The action is a Server Action, which calls
 * requireAdmin() itself - src/proxy.ts cannot see it, and Next's own docs warn
 * that moving one silently removes proxy coverage.
 */
export default async function NewPostPage() {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof NotAuthorisedError) notFound();
    throw error;
  }

  return (
    <main className="wide">
      <h1>New post</h1>
      <p className="lede">Write it, then publish. No rebuild, no deploy.</p>
      <PostForm
        tagSuggestions={listTagSuggestions(db())}
        categorySuggestions={listCategorySuggestions(db())}
      />
    </main>
  );
}
