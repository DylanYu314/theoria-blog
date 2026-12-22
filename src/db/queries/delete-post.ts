import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../client';
import { deletedSlugs, postTranslations, posts } from '../schema';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import { tagSlugsFor } from './tags';
import { categorySlugFor } from './categories';
import { folderSlugsFor } from './folders';

/**
 * Permanent delete (#144) — the counterpart to archiving, for a post that
 * should never have existed.
 *
 * ⛔ Archive stays exactly as it is and is still the right tool for something I
 * might want back. This is not.
 */

export interface DeletedPost {
  slug: string;
  title: string | null;
  wasPublished: boolean;
  /**
   * ⭐ #217. The tags it had, read BEFORE the delete cascades them away — each
   * of those tag pages listed it, and has to be purged (ADR-0004 D6).
   */
  tagSlugs?: string[];
  /** ⭐ #242. Its category's page listed it too. */
  categorySlug?: string | null;
  /** ⭐ #218. Its folders, read before the cascade — each folder page listed it. */
  folderSlugs?: string[];
}

/**
 * ⛔ ONE TRANSACTION, and three kinds of cleanup that are NOT the same kind.
 *
 *  1. `posts` cascades. post_translations, post_revisions and post_tags all
 *     declare `onDelete: 'cascade'`, and client.ts sets `foreign_keys = ON` per
 *     connection — SQLite defaults that OFF, so the cascade is a property of the
 *     connection, not of the schema. A test asserts it rather than trusting it.
 *
 *  2. ⚠️ post_search and post_search_cjk DO NOT cascade. They are FTS5 virtual
 *     tables: no foreign keys, no triggers, nothing. Drop the row and the post
 *     stays findable by search forever, pointing at a URL that no longer
 *     resolves — a failure with no symptom until someone searches.
 *
 *  3. The slug is written to `deleted_slugs`, which is what makes the URL answer
 *     410 rather than 404 and stops the slug being reused.
 */
export function deletePostPermanently(db: Db, id: string): DeletedPost | null {
  let result: DeletedPost | null = null;

  db.transaction((tx) => {
    const post = tx.select().from(posts).where(eq(posts.id, id)).get();
    if (!post) return;

    // The title is only for the admin list, so the source translation is enough.
    const translation = tx
      .select({ title: postTranslations.title })
      .from(postTranslations)
      .where(and(eq(postTranslations.postId, id), eq(postTranslations.locale, DEFAULT_LOCALE)))
      .get();

    // ⚠️ Before the delete: after it, there is no post_id to match on.
    const tagSlugs = tagSlugsFor(tx as unknown as Db, id);
    const categorySlug = categorySlugFor(tx as unknown as Db, id);
    const folderSlugs = folderSlugsFor(tx as unknown as Db, id);
    tx.run(sql`DELETE FROM post_search WHERE post_id = ${id}`);
    tx.run(sql`DELETE FROM post_search_cjk WHERE post_id = ${id}`);

    tx.delete(posts).where(eq(posts.id, id)).run();

    /**
     * ⚠️ `wasPublished` decides whether the URL gets 410 or plain 404. A draft
     * was never at a public address, so claiming it was "gone" would be telling
     * a crawler about a page that never existed.
     *
     * ⛔ A post that has been published and later archived still counts: the URL
     * was public, and that is what the reader's bookmark remembers.
     */
    const wasPublished = post.publishedAt !== null;

    tx.insert(deletedSlugs)
      .values({ slug: post.slug, title: translation?.title ?? null, wasPublished })
      .onConflictDoNothing()
      .run();

    result = { slug: post.slug, title: translation?.title ?? null, wasPublished, tagSlugs, categorySlug, folderSlugs };
  });

  return result;
}

/**
 * Whether this slug belonged to a post that was deleted after being published.
 *
 * ⛔ Used by the public route to answer 410, and by the editor to refuse the
 * slug. Two callers, one query: if they could disagree, a slug could be both
 * reserved and reusable.
 */
export function deletedSlug(db: Db, slug: string): DeletedPost | null {
  const row = db.select().from(deletedSlugs).where(eq(deletedSlugs.slug, slug)).get();
  if (!row) return null;
  return { slug: row.slug, title: row.title, wasPublished: row.wasPublished };
}
