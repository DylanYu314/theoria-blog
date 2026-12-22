import { and, eq, isNotNull, isNull, lte } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { posts } from '@/db/schema';
import { categorySlugFor } from './categories';
import { deletePostPermanently } from './delete-post';
import type { DeletedPost } from './delete-post';
import { folderSlugsFor } from './folders';
import { tagSlugsFor } from './tags';

/**
 * ⭐ #320. Delete becomes Trash: off the site at once, back as a draft on Restore, gone
 * for good after 30 days.
 *
 * ⛔ A trashed post is ALWAYS a draft. Every public query filters on
 * `status = 'published'`, so that one fact is what takes it off the site — not a new
 * filter in each query that one of them could forget.
 */

export const TRASH_DAYS = 30;

export interface Trashed {
  slug: string;
  /** Readers could see it until now — the caller purges these. */
  wasPublished: boolean;
  tagSlugs: string[];
  categorySlug: string | null;
  folderSlugs: string[];
}

export function trashPost(db: Db, id: string, now: number): Trashed | null {
  const post = db.select().from(posts).where(and(eq(posts.id, id), isNull(posts.trashedAt))).get();
  if (!post) return null;
  // Read BEFORE anything changes: these are the pages that listed it.
  const surfaces = { tagSlugs: tagSlugsFor(db, id), categorySlug: categorySlugFor(db, id), folderSlugs: folderSlugsFor(db, id) };
  db.update(posts)
    // ⚠️ The schedule goes too: a trashed post must never be published by the job.
    .set({ status: 'draft', scheduledFor: null, trashedAt: now, updatedAt: now })
    .where(eq(posts.id, id))
    .run();
  return { slug: post.slug, wasPublished: post.status === 'published', ...surfaces };
}

/** Back as the draft it is. ⛔ Never straight to published: restoring cannot surprise a reader. */
export function restoreFromTrash(db: Db, id: string, now: number): boolean {
  return (
    db.update(posts).set({ trashedAt: null, updatedAt: now }).where(and(eq(posts.id, id), isNotNull(posts.trashedAt))).run()
      .changes === 1
  );
}

/** The posts trashed 30 days ago or more, deleted for good through the existing #144 path. */
export function emptyExpiredTrash(db: Db, now: number): DeletedPost[] {
  const due = db
    .select({ id: posts.id })
    .from(posts)
    .where(and(isNotNull(posts.trashedAt), lte(posts.trashedAt, now - TRASH_DAYS * 86_400)))
    .all();
  return due.map((p) => deletePostPermanently(db, p.id)).filter((d): d is DeletedPost => d !== null);
}
