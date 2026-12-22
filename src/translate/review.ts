import { and, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { categorySlugFor } from '@/db/queries/categories';
import { folderSlugsFor } from '@/db/queries/folders';
import { isLive, saveReviewedTranslation, takeDownTranslation, translationOf, translationProgress, TranslationMoved } from '@/db/queries/translations';
import { tagSlugsFor } from '@/db/queries/tags';
import { postRevisions, posts } from '@/db/schema';
import { embedUrlsIn, resolveEmbeds } from '@/embeds/resolve';
import { refreshTranslationCard } from '@/og/translation-card';
import { purgeCloudflare } from '@/lib/cloudflare';
import { siteUrl } from '@/publish/perform';
import { DEFAULT_LOCALE, surfacesFor } from '@/publish/surfaces';
import { PublishRejected, renderPost } from '@/render/publish';
import { sameDoc } from './blocks';
import type { JsonNode, Problem } from './tagged';
import { TARGET_LOCALE } from './translator';

/** ⭐ #347. "I've read this — publish it", saving without publishing, and taking it down. */

export interface ReviewInput {
  postId: string;
  version: string | null;
  stood: string;
  title: string;
  summary: string;
  /** ⛔ A string, for the reason publishAction gives: an object loses its attrs on the way. */
  docJson: string;
  publish: boolean;
  /** The English revision that was on the page, when I said the Chinese matches it now. */
  caughtUpTo: string | null;
  /** For each problem still listed, the block it is in now; -1 when that block is gone. */
  problemBlocks: number[];
}

export type ReviewResult =
  | { ok: true; status: 'machine' | 'reviewed' | 'human'; version: string | null; behind: number; purgeFailures: string[]; embedNotes: string[]; cardNote?: string }
  | { ok: false; error: string };

/**
 * ⛔ #348. The pages the post is on in BOTH languages: each English one links to the Chinese,
 * and that link appears and goes with it.
 */
export async function purgeTranslation(db: Db, postId: string): Promise<string[]> {
  const post = db.select({ slug: posts.slug, status: posts.status }).from(posts).where(eq(posts.id, postId)).get();
  if (post?.status !== 'published') return [];
  const purge = await purgeCloudflare(
    surfacesFor(
      {
        slug: post.slug,
        locales: [DEFAULT_LOCALE, TARGET_LOCALE],
        tagSlugs: tagSlugsFor(db, postId),
        categorySlugs: [categorySlugFor(db, postId)],
        folderSlugs: folderSlugsFor(db, postId),
      },
      siteUrl(),
    ),
  );
  return purge.failures;
}

export async function performReview(db: Db, input: ReviewInput, now: number): Promise<ReviewResult> {
  const title = input.title.trim();
  if (title === '') return { ok: false, error: 'the Chinese needs a title' };
  const stored = translationOf(db, input.postId, TARGET_LOCALE);
  if (!stored) return { ok: false, error: 'there is no Chinese version to save' };

  if (input.caughtUpTo !== null) {
    const revision = db
      .select({ id: postRevisions.id })
      .from(postRevisions)
      .where(and(eq(postRevisions.id, input.caughtUpTo), eq(postRevisions.postId, input.postId), eq(postRevisions.locale, DEFAULT_LOCALE)))
      .get();
    if (!revision) return { ok: false, error: 'the English this was compared with is not in the history any more — reload the page' };
  }

  let body = null;
  const embedNotes: string[] = [];
  try {
    const doc = JSON.parse(input.docJson) as JsonNode;
    if (!sameDoc(doc, JSON.parse(stored.docJson) as JsonNode)) {
      const embeds = await resolveEmbeds(db, embedUrlsIn(doc));
      embedNotes.push(...embeds.notes);
      body = { docJson: JSON.stringify(doc), rendered: await renderPost(doc, { embeds: embeds.views }) };
    }
  } catch (error) {
    if (error instanceof PublishRejected) return { ok: false, error: `${error.message} (${error.reason})` };
    // The schema's own refusal, or JSON's: a sentence either way, and nothing was saved.
    return { ok: false, error: `the document could not be read: ${error instanceof Error ? error.message : String(error)}` };
  }

  // Publishing says I have looked at everything. Saving half way keeps the list, each
  // entry moved to where its block is now.
  const problems: Problem[] = input.publish
    ? []
    : stored.problems.map((problem, i) => {
        const block = input.problemBlocks[i];
        return problem.path.length === 0 || !Number.isInteger(block) ? problem : { ...problem, path: [block!, ...problem.path.slice(1)] };
      });

  let saved;
  try {
    saved = saveReviewedTranslation(
      db,
      { postId: input.postId, locale: TARGET_LOCALE, version: input.version, stood: input.stood, title, summary: input.summary.trim(), body, publish: input.publish, caughtUpTo: input.caughtUpTo, problems },
      now,
    );
  } catch (error) {
    if (error instanceof TranslationMoved) return { ok: false, error: error.message };
    throw error;
  }

  // ⭐ #349. ⛔ Before the purge, so the page the edge fetches next names the new card.
  const card = input.publish ? await refreshTranslationCard(db, input.postId, TARGET_LOCALE) : null;

  // ⛔ Either direction: saving a live one without publishing takes it off the site.
  const purgeFailures = isLive(saved.status) || isLive(stored.status) ? await purgeTranslation(db, input.postId) : [];
  return { ok: true, ...saved, behind: translationProgress(db, TARGET_LOCALE, input.postId).get(input.postId)?.behind ?? 0, purgeFailures, embedNotes, ...(card && card.url === null ? { cardNote: card.reason } : {}) };
}

export async function performTakeDown(db: Db, postId: string, now: number): Promise<{ ok: true; purgeFailures: string[] } | { ok: false; error: string }> {
  if (!takeDownTranslation(db, postId, TARGET_LOCALE, now)) return { ok: false, error: 'it was not public' };
  return { ok: true, purgeFailures: await purgeTranslation(db, postId) };
}
