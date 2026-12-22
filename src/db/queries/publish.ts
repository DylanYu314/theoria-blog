import { eq, and, ne, sql } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { Db } from '@/db/client';
import { deletedSlugs, posts, postTranslations, postRevisions } from '@/db/schema';
import { revisionId } from '@/db/revision-id';
import { encodeRevision } from './revisions';
import { cjkBigrams } from '@/search/cjk';
import type { RenderedPost } from '@/render/publish';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import { recordPaletteValues } from './palette';
import { tagSlugsFor, writePostTags } from './tags';
import { folderSlugsFor } from './folders';
import { categorySlugFor, writePostCategory } from './categories';
import type { TagRef } from './tags';

/**
 * ⭐ ONE TRANSACTION, covering posts, post_translations, both search indexes and
 * post_revisions.
 *
 * The reason is §2.5: a search index row must never outlive the post it
 * describes. Written separately, a crash between the two leaves the index
 * pointing at a post that does not exist - and the symptom is a search result
 * that 404s, which looks like a routing bug and is not.
 */

export type PostStatus = 'draft' | 'scheduled' | 'private' | 'published' | 'archived';

export interface PublishInput {
  /** Omit to create. Supplying it updates that post in place. */
  id?: string;
  slug: string;
  locale: string;
  title: string;
  summary?: string | null;
  docJson: unknown;
  status: PostStatus;
  /**
   * ⭐ #212. The column, the type and the home page's
   * `orderBy(desc(posts.pinned), ...)` have all existed since migration 0000 —
   * nothing ever wrote it, so the sort has never run with a true value. Optional
   * so an omitted field cannot silently unpin something.
   */
  pinned?: boolean;
  /**
   * ⭐ #217. The post's tags, replacing whatever it had. ⚠️ Optional for the same
   * reason as `pinned`: a caller that does not send them must not silently
   * untag the post.
   */
  tags?: TagRef[];
  /** ⭐ #242. `null` clears it; omitted leaves it as it is. */
  category?: TagRef | null;
  /**
   * ⭐ #318. Unix seconds. Kept only while the status is `scheduled` or `private` (#409,
   * where null means never and omitted leaves the date it has); any other status clears it, so a post that was scheduled and then published or unscheduled never
   * keeps saying "publishes <date>" (#104).
   */
  scheduledFor?: number | null;
  rendered: RenderedPost;
  now?: number;
}

export interface PublishOutcome {
  id: string;
  slug: string;
  status: PostStatus;
  created: boolean;
  /** ⛔ Whether readers could see it BEFORE this save — unpublishing changes pages too. */
  wasPublished: boolean;
  /**
   * ⛔ #271. The slug it had BEFORE this save, when an edit changed it — that url was
   * public and the edge still holds it. Null for a new post or an unchanged slug.
   */
  previousSlug: string | null;
  /** ⛔ ADR-0004 D6: both, so a tag removed by this save gets its page purged. */
  tagSlugs: { before: string[]; after: string[] };
  /** ⛔ ADR-0004 D6, as for tags: moving a post changes the page it left. */
  categorySlugs: { before: string | null; after: string | null };
  /**
   * ⭐ #218. The folders it is in. One list, not before/after: a save never
   * changes membership — that is built on the folder — but it can change what a
   * folder page shows (a title, or whether the post is listed at all).
   */
  folderSlugs: string[];
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * ⚠️ The FTS5 tables are virtual, and Drizzle cannot model a virtual table - so
 * these four statements are raw SQL by necessity, not by preference. They run
 * inside the same transaction as everything else.
 */
export function reindex(
  tx: Db,
  postId: string,
  locale: string,
  title: string,
  summary: string,
  plainText: string,
): void {
  tx.run(sql`DELETE FROM post_search WHERE post_id = ${postId} AND locale = ${locale}`);
  tx.run(sql`DELETE FROM post_search_cjk WHERE post_id = ${postId} AND locale = ${locale}`);

  tx.run(sql`
    INSERT INTO post_search (post_id, locale, title, summary, body)
    VALUES (${postId}, ${locale}, ${title}, ${summary}, ${plainText})
  `);

  // ⭐ The CJK index stores BIGRAMS, not the text - issue #9. The same pure
  // function the search query uses, so the two cannot disagree about what a
  // token is.
  tx.run(sql`
    INSERT INTO post_search_cjk (post_id, locale, title, summary, body)
    VALUES (
      ${postId}, ${locale},
      ${cjkBigrams(title)}, ${cjkBigrams(summary)}, ${cjkBigrams(plainText)}
    )
  `);
}

/**
 * ⛔ A slug left behind by a permanent delete is reserved (#144).
 *
 * ⚠️ Enforced HERE, inside the transaction, rather than in the action that
 * calls it. Two reasons, and the second is the real one:
 *
 *  1. every caller of savePost gets the rule, not just the one I remembered
 *  2. `performPublish` reaches for the module-level `db()`, so a check written
 *     there has no seam to test through - and this project has no test of
 *     performPublish at all. A rule I cannot drive from a test is a rule I am
 *     hoping about.
 */
export class SlugReserved extends Error {
  constructor(readonly slug: string) {
    super(`the slug "${slug}" belonged to a post that was deleted permanently`);
    this.name = 'SlugReserved';
  }
}

/**
 * ⛔ #271. A slug another LIVE post already has. The unique index on posts.slug is
 * what used to notice — by throwing SQLite's own error out of the transaction, which
 * the API answered with an empty 500. Checked here, in the same transaction and for
 * the same reasons as SlugReserved, so it reaches the form as a sentence.
 */
export class SlugTaken extends Error {
  constructor(
    readonly slug: string,
    readonly title: string | null,
  ) {
    super(`the slug "${slug}" is already used by ${title ? `“${title}”` : 'another post'}`);
    this.name = 'SlugTaken';
  }
}

export function savePost(db: Db, input: PublishInput): PublishOutcome {
  const at = input.now ?? nowSeconds();
  const docJson = JSON.stringify(input.docJson);
  const summary = input.summary ?? '';

  let outcome!: PublishOutcome;

  db.transaction((tx) => {
    const existing = input.id
      ? tx.select().from(posts).where(eq(posts.id, input.id)).get()
      : undefined;

    const id = existing?.id ?? input.id ?? ulid();
    const created = !existing;

    /**
     * ⛔ Reusing a deleted post's slug would send an old bookmark to something
     * unrelated - the failure the reservation exists to prevent, arriving by the
     * back door.
     *
     * ⚠️ I wrote this behind `if (existing?.slug !== input.slug)` first, to let
     * an edit keep its own slug. Then I replaced that condition with `if (true)`
     * to watch a test fail, and nothing did - because a live post can never HOLD
     * a reserved slug: the reservation is written in the same transaction that
     * deletes its post. The condition could not change any outcome, so it was
     * decoration, and it is gone. The edit case is still covered by a test,
     * which is what proves the plain version is safe.
     */
    const reserved = tx
      .select({ slug: deletedSlugs.slug })
      .from(deletedSlugs)
      .where(eq(deletedSlugs.slug, input.slug))
      .get();
    if (reserved) throw new SlugReserved(input.slug);

    // ⚠️ ANOTHER post: a post keeping its own slug on an edit is the ordinary case.
    const holder = tx
      .select({ id: posts.id, title: postTranslations.title })
      .from(posts)
      .leftJoin(postTranslations, and(eq(postTranslations.postId, posts.id), eq(postTranslations.locale, DEFAULT_LOCALE)))
      .where(and(eq(posts.slug, input.slug), ne(posts.id, id)))
      .get();
    if (holder) throw new SlugTaken(input.slug, holder.title);

    // ⚠️ published_at is set the FIRST time a post goes live and never moved
    // afterwards. Re-stamping it on every edit would silently reorder the whole
    // archive every time I fixed a typo.
    const publishedAt =
      input.status === 'published' ? (existing?.publishedAt ?? at) : (existing?.publishedAt ?? null);

    const kept = existing?.scheduledFor ?? null;
    const scheduledFor =
      input.status === 'scheduled'
        ? (input.scheduledFor ?? kept)
        : input.status === 'private'
          ? // ⛔ #409. Only a private post's own date is kept: one scheduled for tomorrow and then
            // made private must not open tomorrow.
            input.scheduledFor === undefined && existing?.status === 'private'
            ? kept
            : (input.scheduledFor ?? null)
          : null;
    // ⛔ A scheduled post with no time would wait for ever, saying nothing.
    if (input.status === 'scheduled' && scheduledFor === null) throw new Error('a scheduled post needs a time');

    if (created) {
      tx.insert(posts)
        .values({
          id,
          slug: input.slug,
          status: input.status,
          publishedAt,
          scheduledFor,
          pinned: input.pinned ?? false,
          createdAt: at,
          updatedAt: at,
        })
        .run();
    } else {
      /**
       * ⚠️ `pinned` falls back to what is ALREADY STORED, not to false. An edit
       * that does not mention pinning must not quietly unpin the post - and every
       * caller that predates #212 omits it.
       */
      tx.update(posts)
        .set({
          slug: input.slug,
          status: input.status,
          publishedAt,
          scheduledFor,
          // ⭐ #320. Any save takes a post out of Trash: a post I am working on is not
          // rubbish, and a post must never be both published and trashed.
          trashedAt: null,
          pinned: input.pinned ?? existing?.pinned ?? false,
          updatedAt: at,
        })
        .where(eq(posts.id, id))
        .run();
    }

    const translation = tx
      .select()
      .from(postTranslations)
      .where(and(eq(postTranslations.postId, id), eq(postTranslations.locale, input.locale)))
      .get();

    const values = {
      postId: id,
      locale: input.locale,
      title: input.title,
      summary,
      docJson,
      html: input.rendered.html,
      plainText: input.rendered.plainText,
      tocJson: JSON.stringify(input.rendered.tocJson),
      wordCount: input.rendered.wordCount,
      readingSeconds: input.rendered.readingSeconds,
      updatedAt: at,
    };

    if (translation) {
      tx.update(postTranslations)
        .set(values)
        .where(eq(postTranslations.id, translation.id))
        .run();
    } else {
      tx.insert(postTranslations)
        .values({ id: ulid(), ...values, createdAt: at })
        .run();
    }

    // ⚠️ A revision only when the content actually changed. Most autosaves are
    // identical to the one before, and §2.2 measures that as the bulk of the
    // database's growth. ⭐ #302: the title and summary count as content now, and
    // travel with the revision, so a restore can bring them back too.
    if (
      !translation ||
      translation.docJson !== docJson ||
      translation.title !== input.title ||
      (translation.summary ?? '') !== summary
    ) {
      tx.insert(postRevisions)
        .values({
          id: revisionId(),
          postId: id,
          locale: input.locale,
          // ⭐ #317: compressed, like every revision now. Rows from before stay `none`.
          ...encodeRevision(docJson),
          title: input.title,
          summary,
          kind: input.status === 'published' ? 'publish' : 'save',
          createdAt: at,
        })
        .run();
    }

    reindex(tx as unknown as Db, id, input.locale, input.title, summary, input.rendered.plainText);

    /**
     * ⭐ #149. The colours and sizes this render actually used, added to the
     * palette in the SAME transaction as the html that references them.
     *
     * ⛔ Not after the commit: a post whose html says `class="tc-a3b7c1"` with
     * no rule behind it renders that text unstyled, and the failure is invisible
     * because the page is otherwise fine. The two facts have to land together.
     *
     * ⚠️ Recorded for drafts too. A draft is a post I am about to publish, and
     * the preview is the screen whose whole job is showing me what it will look
     * like.
     */
    recordPaletteValues(tx as unknown as Db, input.rendered.palette);

    // ⭐ #217. In the same transaction as the post, so a tag page can never list
    // a post whose save failed.
    const tagSlugs = input.tags
      ? writePostTags(tx as unknown as Db, id, input.tags, input.locale)
      : (() => {
          const current = tagSlugsFor(tx as unknown as Db, id);
          return { before: current, after: current };
        })();

    const categorySlugs =
      input.category !== undefined
        ? writePostCategory(tx as unknown as Db, id, input.category, input.locale)
        : (() => {
            const current = categorySlugFor(tx as unknown as Db, id);
            return { before: current, after: current };
          })();

    outcome = {
      id,
      slug: input.slug,
      status: input.status,
      created,
      wasPublished: existing?.status === 'published',
      previousSlug: existing && existing.slug !== input.slug ? existing.slug : null,
      tagSlugs,
      categorySlugs,
      folderSlugs: folderSlugsFor(tx as unknown as Db, id),
    };
  });

  return outcome;
}
