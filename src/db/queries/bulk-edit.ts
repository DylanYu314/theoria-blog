import { eq, inArray } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { folderPosts, folders, posts } from '@/db/schema';
import { MAX_TAGS_PER_POST } from '@/lib/taxonomy-slug';
import type { TagRef } from '@/lib/taxonomy-slug';
import { categorySlugFor, writePostCategory } from './categories';
import { folderSlugsFor, MAX_FOLDER_POSTS } from './folders';
import { tagsForPost, tagSlugsFor, writePostTags } from './tags';
import type { PostStatus } from './publish';

/** ⭐ #306. One change to several posts, instead of opening each one. */
export type BulkChange =
  /** null clears it. */
  | { kind: 'category'; category: TagRef | null }
  | { kind: 'add-tags'; tags: TagRef[] }
  | { kind: 'remove-tags'; tags: TagRef[] }
  | { kind: 'add-to-folder'; folderId: string };

export const MAX_BULK_POSTS = 200;

/** A post this really changed, with every page it was or is now listed on (ADR-0004 D6). */
export interface BulkChanged {
  id: string;
  slug: string;
  status: PostStatus;
  tagSlugs: string[];
  categorySlugs: (string | null)[];
  folderSlugs: string[];
}

export type BulkResult = { ok: true; changed: BulkChanged[]; unchanged: number } | { ok: false; error: string };

/** Thrown inside the transaction so everything already written in it is undone. */
class Refused extends Error {}

/**
 * ⛔ ALL OR NOTHING. If the fourth of five posts would pass the tag limit, none of the five
 * change: "three of them worked" is a list I would have to go and check by hand.
 *
 * ⛔ `updated_at` is NOT touched. It is when I last saved the WRITING. The editor offers an
 * autosave only when it is newer than that, so moving it here would silently stop offering
 * unsaved work on every post I ticked — and the sitemap would call them all rewritten.
 */
export function bulkEdit(db: Db, ids: string[], change: BulkChange): BulkResult {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return { ok: false, error: 'no posts are ticked' };
  if (wanted.length > MAX_BULK_POSTS) return { ok: false, error: `at most ${MAX_BULK_POSTS} posts at a time` };

  const changed: BulkChanged[] = [];
  try {
    db.transaction((transaction) => {
      const tx = transaction as unknown as Db;
      const found = new Map(
        tx
          .select({ id: posts.id, slug: posts.slug, status: posts.status })
          .from(posts)
          .where(inArray(posts.id, wanted))
          .all()
          .map((row) => [row.id, row]),
      );
      if (found.size !== wanted.length) throw new Refused('one of those posts no longer exists — reload the page');

      // ⚠️ In the order they were ticked down the page, so a folder is filled in that order.
      const rows = wanted.map((id) => found.get(id)!);
      const append = change.kind === 'add-to-folder' ? folderAppender(tx, change.folderId) : null;

      for (const post of rows) {
        const listed = () => ({
          tags: tagSlugsFor(tx, post.id),
          category: categorySlugFor(tx, post.id),
          folders: folderSlugsFor(tx, post.id),
        });
        const before = listed();

        if (change.kind === 'category') writePostCategory(tx, post.id, change.category);
        else if (append) append(post.id);
        else if (change.kind !== 'add-to-folder') {
          const named = new Set(change.tags.map((tag) => tag.slug));
          const kept = tagsForPost(tx, post.id).filter((tag) => !named.has(tag.slug));
          const next = change.kind === 'add-tags' ? [...kept, ...change.tags] : kept;
          if (change.kind === 'add-tags' && next.length > MAX_TAGS_PER_POST) {
            throw new Refused(
              `nothing was changed: /${post.slug} would have ${next.length} tags, and a post can have at most ${MAX_TAGS_PER_POST}`,
            );
          }
          writePostTags(tx, post.id, next);
        }

        const after = listed();
        if (JSON.stringify(before) === JSON.stringify(after)) continue;
        changed.push({
          id: post.id,
          slug: post.slug,
          status: post.status,
          tagSlugs: [...new Set([...before.tags, ...after.tags])],
          categorySlugs: [...new Set([before.category, after.category])],
          folderSlugs: [...new Set([...before.folders, ...after.folders])],
        });
      }
    });
  } catch (error) {
    if (error instanceof Refused) return { ok: false, error: error.message };
    throw error;
  }
  return { ok: true, changed, unchanged: wanted.length - changed.length };
}

/** Adds posts to the END of a folder. One already in it keeps its place in the order. */
function folderAppender(tx: Db, folderId: string): (postId: string) => void {
  if (!tx.select({ id: folders.id }).from(folders).where(eq(folders.id, folderId)).get()) {
    throw new Refused('that folder no longer exists — reload the page');
  }
  const members = tx
    .select({ postId: folderPosts.postId, position: folderPosts.position })
    .from(folderPosts)
    .where(eq(folderPosts.folderId, folderId))
    .all();
  const inside = new Set(members.map((member) => member.postId));
  let position = Math.max(-1, ...members.map((member) => member.position));
  return (postId) => {
    if (inside.has(postId)) return;
    if (inside.size >= MAX_FOLDER_POSTS) throw new Refused(`nothing was changed: a folder holds at most ${MAX_FOLDER_POSTS} posts`);
    inside.add(postId);
    tx.insert(folderPosts).values({ folderId, postId, position: ++position }).run();
  };
}
