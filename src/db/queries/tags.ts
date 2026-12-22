import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { Db } from '@/db/client';
import { posts, postTags, postTranslations, tags, tagTranslations } from '@/db/schema';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import type { PostListItem } from './posts';

/**
 * ⭐ #217, ADR-0004. Tags — free text, matched by slug.
 *
 * ⚠️ The tables have existed since migration 0000 and nothing has read or
 * written them until now: `tags` holds the slug, which is the identity, and
 * `tag_translations` the name, per locale, so Phase 6 can translate a name
 * without moving its url.
 *
 * ⛔ The public queries here filter `status = 'published'` like every other one
 * in src/db/queries (ADR-0004 D7). A tag page that listed a draft would publish
 * its title.
 */

export type { TagRef } from '@/lib/taxonomy-slug';
import type { TagRef } from '@/lib/taxonomy-slug';
import { readable } from './readable';

/** The slugs of a post's tags, whatever its status. */
export function tagSlugsFor(db: Db, postId: string): string[] {
  return db
    .select({ slug: tags.slug })
    .from(postTags)
    .innerJoin(tags, eq(tags.id, postTags.tagId))
    .where(eq(postTags.postId, postId))
    .all()
    .map((row) => row.slug)
    .sort();
}

/**
 * Replaces a post's tags. Runs INSIDE savePost's transaction.
 *
 * ⭐ A slug that already exists is that tag, and keeps the name it was FIRST
 * given — typing `maths` onto a post joins `Maths`, it does not rename it.
 *
 * ⛔ Returns the slugs BEFORE and AFTER, because ADR-0004 D6: removing a tag
 * changes that tag's page too, and purging only the new ones leaves the old page
 * listing a post that is no longer tagged.
 */
export function writePostTags(
  tx: Db,
  postId: string,
  wanted: TagRef[],
  locale: string = DEFAULT_LOCALE,
): { before: string[]; after: string[] } {
  const before = tagSlugsFor(tx, postId);
  tx.delete(postTags).where(eq(postTags.postId, postId)).run();

  for (const { slug, name } of wanted) {
    let tag = tx.select({ id: tags.id }).from(tags).where(eq(tags.slug, slug)).get();
    if (!tag) {
      tag = { id: ulid() };
      tx.insert(tags).values({ id: tag.id, slug }).run();
      tx.insert(tagTranslations).values({ tagId: tag.id, locale, name }).run();
    }
    tx.insert(postTags).values({ postId, tagId: tag.id }).onConflictDoNothing().run();
  }

  return { before, after: tagSlugsFor(tx, postId) };
}

/** ⭐ #348. In the language asked for, else the English one I wrote, and only then the slug. */
const nameOf = sql<string>`coalesce(${tagTranslations.name}, (SELECT mine.name FROM tag_translations mine WHERE mine.tag_id = ${tags.id} AND mine.locale = ${DEFAULT_LOCALE}), ${tags.slug})`;

/** A post's tags for display, by name. Used for drafts too — the editor shows them. */
export function tagsForPost(db: Db, postId: string, locale: string = DEFAULT_LOCALE): TagRef[] {
  return db
    .select({ slug: tags.slug, name: nameOf })
    .from(postTags)
    .innerJoin(tags, eq(tags.id, postTags.tagId))
    .leftJoin(tagTranslations, and(eq(tagTranslations.tagId, tags.id), eq(tagTranslations.locale, locale)))
    .where(eq(postTags.postId, postId))
    .orderBy(asc(nameOf))
    .all();
}

/**
 * ⭐ The suggestions the post form offers, most-used first, so the tag I meant
 * is the first one I see — which is what keeps `Maths` from becoming three tags.
 */
export function listTagSuggestions(db: Db, locale: string = DEFAULT_LOCALE): TagRef[] {
  return db
    .select({ slug: tags.slug, name: nameOf, uses: sql<number>`count(${postTags.postId})` })
    .from(tags)
    .leftJoin(postTags, eq(postTags.tagId, tags.id))
    .leftJoin(tagTranslations, and(eq(tagTranslations.tagId, tags.id), eq(tagTranslations.locale, locale)))
    .groupBy(tags.id)
    .having(sql`count(${postTags.postId}) > 0`)
    .orderBy(desc(sql`count(${postTags.postId})`), asc(nameOf))
    .all()
    .map(({ slug, name }) => ({ slug, name }));
}

/** Tags for many published posts at once, for a list page. One query, not one per row. */
export function tagsForPosts(db: Db, postIds: string[], locale: string = DEFAULT_LOCALE): Map<string, TagRef[]> {
  const result = new Map<string, TagRef[]>();
  if (postIds.length === 0) return result;
  const rows = db
    .select({ postId: postTags.postId, slug: tags.slug, name: nameOf })
    .from(postTags)
    .innerJoin(tags, eq(tags.id, postTags.tagId))
    .leftJoin(tagTranslations, and(eq(tagTranslations.tagId, tags.id), eq(tagTranslations.locale, locale)))
    .where(inArray(postTags.postId, postIds))
    .orderBy(asc(nameOf))
    .all();
  for (const { postId, slug, name } of rows) {
    result.set(postId, [...(result.get(postId) ?? []), { slug, name }]);
  }
  return result;
}

/**
 * ⭐ #305. Every tag a reader can open, by name, with how many posts its page lists.
 *
 * ⛔ Published posts only, and so a tag only drafts carry is ABSENT, not "0 posts": its
 * name would be the title of something I have not said yet (D4, D7).
 */
export function listPublicTags(db: Db, locale: string = DEFAULT_LOCALE): (TagRef & { postCount: number })[] {
  return db
    .select({ slug: tags.slug, name: nameOf, postCount: sql<number>`count(${posts.id})` })
    .from(tags)
    .innerJoin(postTags, eq(postTags.tagId, tags.id))
    .innerJoin(posts, eq(posts.id, postTags.postId))
    .innerJoin(postTranslations, and(eq(postTranslations.postId, posts.id), readable(locale)))
    .leftJoin(tagTranslations, and(eq(tagTranslations.tagId, tags.id), eq(tagTranslations.locale, locale)))
    .groupBy(tags.id)
    .orderBy(sql`${nameOf} COLLATE NOCASE`)
    .all();
}

export interface TagPage {
  tag: TagRef;
  posts: PostListItem[];
}

/**
 * ⛔ ADR-0004 D4: null when the tag has NO PUBLISHED post — a tag that exists
 * only on drafts, or on nothing, must 404 exactly like a tag that never existed.
 * A page that lists nothing is the thin page; one that lists a draft leaks it.
 *
 * Newest first, and NOT pinned-first: a tag page is a record of what I wrote
 * about something, the reasoning the feed already writes down.
 */
export function getTagPage(db: Db, slug: string, locale: string = DEFAULT_LOCALE): TagPage | null {
  const tag = db
    .select({ id: tags.id, slug: tags.slug, name: nameOf })
    .from(tags)
    .leftJoin(tagTranslations, and(eq(tagTranslations.tagId, tags.id), eq(tagTranslations.locale, locale)))
    .where(eq(tags.slug, slug))
    .get();
  if (!tag) return null;

  const rows = db
    .select({ post: posts, translation: postTranslations })
    .from(postTags)
    .innerJoin(posts, eq(posts.id, postTags.postId))
    .innerJoin(postTranslations, eq(postTranslations.postId, posts.id))
    .where(and(eq(postTags.tagId, tag.id), readable(locale)))
    .orderBy(desc(posts.publishedAt))
    .all();
  if (rows.length === 0) return null;

  return {
    tag: { slug: tag.slug, name: tag.name },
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

/** ⭐ #243. How many related posts a post shows. Three: a nudge, not a second home page. */
export const RELATED_LIMIT = 3;

/**
 * ⭐ #243. Other published posts that share the most tags with this one —
 * through the reverse `post_tags` index whose comment has said *"what drives
 * related-posts"* since migration 0000.
 *
 * Ranked by how many tags are shared, THEN newest. ⛔ The order matters and is
 * tested with a fixture where the post sharing more tags is the older one — a
 * query that secretly sorted by date would pass any fixture that did not.
 *
 * ⛔ Never the post itself, never a draft or an archived post (D7). A post with
 * no tags, or no overlap, gets NOTHING — not three random posts.
 *
 * ⚠️ Not purged when a related post changes: purging every post that shares a
 * tag on every publish would spend the free plan's purge budget on a list that
 * is allowed to be an hour stale. The cost is a related link to a just-unpublished
 * post that 404s, for at most one TTL.
 */
export function relatedPosts(db: Db, postId: string, locale: string = DEFAULT_LOCALE): PostListItem[] {
  const shared = sql<number>`count(*)`;
  const rows = db
    .select({ post: posts, translation: postTranslations, shared })
    .from(postTags)
    .innerJoin(sql`${postTags} AS theirs`, sql`theirs.tag_id = ${postTags.tagId} AND theirs.post_id != ${postTags.postId}`)
    .innerJoin(posts, sql`${posts.id} = theirs.post_id`)
    .innerJoin(postTranslations, eq(postTranslations.postId, posts.id))
    .where(and(eq(postTags.postId, postId), readable(locale)))
    .groupBy(posts.id)
    .orderBy(desc(shared), desc(posts.publishedAt))
    .limit(RELATED_LIMIT)
    .all();

  return rows.map((row) => ({
    slug: row.post.slug,
    title: row.translation.title,
    summary: row.translation.summary,
    wordCount: row.translation.wordCount,
    readingSeconds: row.translation.readingSeconds,
    publishedAt: row.post.publishedAt,
    updatedAt: row.post.updatedAt,
    pinned: row.post.pinned,
  }));
}
