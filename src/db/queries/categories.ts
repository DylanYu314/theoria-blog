import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { Db } from '@/db/client';
import { categories, categoryTranslations, posts, postTranslations } from '@/db/schema';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import type { TagRef } from '@/lib/taxonomy-slug';
import type { PostListItem } from './posts';
import { readable } from './readable';

/**
 * ⭐ #242, ADR-0004 D2. One category per post, or none — `posts.category_id`,
 * which migration 0000 created and nothing has written until now.
 *
 * ⛔ The public queries filter `status = 'published'` (D7), like every other one.
 */

/** ⭐ #348. In the language asked for, else the English one I wrote, and only then the slug. */
const nameOf = sql<string>`coalesce(${categoryTranslations.name}, (SELECT mine.name FROM category_translations mine WHERE mine.category_id = ${categories.id} AND mine.locale = ${DEFAULT_LOCALE}), ${categories.slug})`;

/** The slug of a post's category, whatever its status. */
export function categorySlugFor(db: Db, postId: string): string | null {
  return (
    db
      .select({ slug: categories.slug })
      .from(posts)
      .innerJoin(categories, eq(categories.id, posts.categoryId))
      .where(eq(posts.id, postId))
      .get()?.slug ?? null
  );
}

/**
 * Sets a post's category. Runs INSIDE savePost's transaction.
 *
 * ⭐ An existing slug is that category and keeps its FIRST name. ⛔ Returns the
 * slug before and after, so both pages are purged (D6) — moving a post from Life
 * to Engineering changes both lists.
 */
export function writePostCategory(
  tx: Db,
  postId: string,
  wanted: TagRef | null,
  locale: string = DEFAULT_LOCALE,
): { before: string | null; after: string | null } {
  const before = categorySlugFor(tx, postId);
  let categoryId: string | null = null;
  if (wanted) {
    const existing = tx.select({ id: categories.id }).from(categories).where(eq(categories.slug, wanted.slug)).get();
    categoryId = existing?.id ?? ulid();
    if (!existing) {
      tx.insert(categories).values({ id: categoryId, slug: wanted.slug }).run();
      tx.insert(categoryTranslations).values({ categoryId, locale, name: wanted.name }).run();
    }
  }
  tx.update(posts).set({ categoryId }).where(eq(posts.id, postId)).run();
  return { before, after: categorySlugFor(tx, postId) };
}

/** ⭐ #306. The category name of many posts at once, for the admin list. */
export function categoriesForPosts(db: Db, postIds: string[], locale: string = DEFAULT_LOCALE): Map<string, string> {
  if (postIds.length === 0) return new Map();
  return new Map(
    db
      .select({ postId: posts.id, name: nameOf })
      .from(posts)
      .innerJoin(categories, eq(categories.id, posts.categoryId))
      .leftJoin(categoryTranslations, and(eq(categoryTranslations.categoryId, categories.id), eq(categoryTranslations.locale, locale)))
      .where(inArray(posts.id, postIds))
      .all()
      .map((row) => [row.postId, row.name]),
  );
}

/** A post's category for display, drafts included — the editor shows it. */
export function categoryForPost(db: Db, postId: string, locale: string = DEFAULT_LOCALE): TagRef | null {
  return (
    db
      .select({ slug: categories.slug, name: nameOf })
      .from(posts)
      .innerJoin(categories, eq(categories.id, posts.categoryId))
      .leftJoin(categoryTranslations, and(eq(categoryTranslations.categoryId, categories.id), eq(categoryTranslations.locale, locale)))
      .where(eq(posts.id, postId))
      .get() ?? null
  );
}

/** ⭐ The categories the form offers, most-used first; one nothing uses is not offered. */
export function listCategorySuggestions(db: Db, locale: string = DEFAULT_LOCALE): TagRef[] {
  return db
    .select({ slug: categories.slug, name: nameOf })
    .from(categories)
    .innerJoin(posts, eq(posts.categoryId, categories.id))
    .leftJoin(categoryTranslations, and(eq(categoryTranslations.categoryId, categories.id), eq(categoryTranslations.locale, locale)))
    .groupBy(categories.id)
    .orderBy(desc(sql`count(${posts.id})`), nameOf)
    .all();
}

/** ⭐ #305. As listPublicTags: only what a reader can open, so a category of drafts is absent. */
export function listPublicCategories(db: Db, locale: string = DEFAULT_LOCALE): (TagRef & { postCount: number })[] {
  return db
    .select({ slug: categories.slug, name: nameOf, postCount: sql<number>`count(${posts.id})` })
    .from(categories)
    .innerJoin(posts, eq(posts.categoryId, categories.id))
    .innerJoin(postTranslations, and(eq(postTranslations.postId, posts.id), readable(locale)))
    .leftJoin(categoryTranslations, and(eq(categoryTranslations.categoryId, categories.id), eq(categoryTranslations.locale, locale)))
    .groupBy(categories.id)
    .orderBy(sql`${nameOf} COLLATE NOCASE`)
    .all();
}

export interface CategoryPage {
  category: TagRef;
  posts: PostListItem[];
}

/**
 * ⛔ D4: null when no PUBLISHED post is in it — a category of drafts, an emptied
 * one, and one that never existed must all 404 alike. Newest first, not pinned.
 */
export function getCategoryPage(db: Db, slug: string, locale: string = DEFAULT_LOCALE): CategoryPage | null {
  const category = db
    .select({ id: categories.id, slug: categories.slug, name: nameOf })
    .from(categories)
    .leftJoin(categoryTranslations, and(eq(categoryTranslations.categoryId, categories.id), eq(categoryTranslations.locale, locale)))
    .where(eq(categories.slug, slug))
    .get();
  if (!category) return null;

  const rows = db
    .select({ post: posts, translation: postTranslations })
    .from(posts)
    .innerJoin(postTranslations, eq(postTranslations.postId, posts.id))
    .where(and(eq(posts.categoryId, category.id), readable(locale)))
    .orderBy(desc(posts.publishedAt))
    .all();
  if (rows.length === 0) return null;

  return {
    category: { slug: category.slug, name: category.name },
    posts: rows.map((row) => ({
      slug: row.post.slug,
      title: row.translation.title,
      summary: row.translation.summary,
      wordCount: row.translation.wordCount,
      readingSeconds: row.translation.readingSeconds,
      publishedAt: row.post.publishedAt,
      updatedAt: row.post.updatedAt,
      pinned: row.post.pinned,
    })),
  };
}
