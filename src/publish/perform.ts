import { SITE } from '@/site';
import { refreshTranslationCard } from '@/og/translation-card';
import { db } from '@/db/client';
import { purgeCloudflare } from '@/lib/cloudflare';
import { renderPost, PublishRejected } from '@/render/publish';
import { savePost, SlugReserved, SlugTaken } from '@/db/queries/publish';
import type { PublishOutcome } from '@/db/queries/publish';
import type { PostStatus } from '@/db/queries/publish';
import { surfacesFor, localePath, DEFAULT_LOCALE } from '@/publish/surfaces';
import { parseCategory, parseTags } from '@/lib/taxonomy-slug';
import type { TagRef } from '@/lib/taxonomy-slug';
import { publicLocales } from '@/db/queries/readable';
import { eq } from 'drizzle-orm';
import { posts } from '@/db/schema';
import { ensureCard } from '@/og/publish-card';
import { embedUrlsIn, resolveEmbeds } from '@/embeds/resolve';
import type { CardOutcome } from '@/og/publish-card';

/**
 * ⭐ The publish core, shared by the Server Action and POST /api/admin/posts.
 *
 * ⚠️ Two entry points, ONE implementation, deliberately. Guard 1 publishes
 * through the API because a shell script cannot invoke a Server Action - and a
 * guard that exercised a second, parallel implementation would prove that the
 * copy works, which is not the thing I need to know.
 *
 * ⛔ Neither caller's auth lives here. requireAdmin() is called by each entry
 * point, because "the shared function checks it" is exactly the arrangement
 * that breaks when someone adds a third caller. Guard 2 (#40) asserts both.
 */

export interface PerformPublishInput {
  id?: string;
  slug: string;
  locale?: string;
  title: string;
  summary?: string;
  /**
   * ⛔ A JSON STRING. Passed as an object through a Server Action it arrives as
   * a React "temporary client reference", and ProseMirror reading .attrs.level
   * off it throws `Cannot access level on the server` - which surfaces as a
   * malformed-document error rather than a transport one. See #37.
   */
  docJson: string;
  status: PostStatus;
  /** ⭐ #212. Omitted means "leave it as it is", not "unpin". */
  pinned?: boolean;
  /** ⭐ #217. Tag NAMES as typed. Omitted means "leave them as they are", not "untag". */
  tags?: string[];
  /** ⭐ #242. The category NAME as typed; `''` clears it, omitted leaves it. */
  category?: string;
  /**
   * ⭐ #318. Unix seconds, in the future. Required when `status` is `scheduled`; for `private`
   * (#409) it is when the post opens itself, null for never, omitted to leave it as it is.
   */
  scheduledFor?: number | null;
}

/** ⭐ #318. Scheduling closer than this is refused: the runner might publish it before the page answers. */
export const MIN_SCHEDULE_LEAD_SECONDS = 60;

export type PerformPublishResult =
  | {
      ok: true;
      id: string;
      slug: string;
      status: PostStatus;
      url: string;
      purgeFailures: string[];
      /** ⭐ #118. Why this published post has no social card, when it has none. */
      cardNote?: string;
      /** ⭐ #245. Each embed that is a plain link, or a card without its picture, and why. */
      embedNotes?: string[];
    }
  | { ok: false; error: string; reason?: string };

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function siteUrl(env: Record<string, string | undefined> = process.env): string {
  const domain = env.BLOG_DOMAIN ?? SITE.domain;
  return domain === 'localhost' ? 'http://localhost:3000' : `https://${domain}`;
}

export async function performPublish(input: PerformPublishInput): Promise<PerformPublishResult> {
  if (!SLUG.test(input.slug)) {
    return { ok: false, error: 'slug must be lower-case words joined by dashes' };
  }


  if (input.title.trim() === '') {
    return { ok: false, error: 'a post needs a title' };
  }

  if (input.status === 'scheduled' || (input.status === 'private' && input.scheduledFor != null)) {
    const now = Math.floor(Date.now() / 1000);
    if (typeof input.scheduledFor !== 'number' || !Number.isFinite(input.scheduledFor)) {
      return { ok: false, error: 'a scheduled post needs a date and time', reason: 'schedule-missing' };
    }
    if (input.scheduledFor < now + MIN_SCHEDULE_LEAD_SECONDS) {
      return { ok: false, error: 'the scheduled time has to be at least a minute from now', reason: 'schedule-in-past' };
    }
  }

  const locale = input.locale ?? DEFAULT_LOCALE;

  let tags: TagRef[] | undefined;
  if (input.tags) {
    const parsed = parseTags(input.tags);
    if ('error' in parsed) return { ok: false, error: parsed.error, reason: 'tags' };
    tags = parsed.tags;
  }

  let category: TagRef | null | undefined;
  if (input.category !== undefined) {
    const parsed = parseCategory(input.category);
    if ('error' in parsed) return { ok: false, error: parsed.error, reason: 'category' };
    category = parsed.category;
  }

  let doc: unknown;
  try {
    doc = JSON.parse(input.docJson);
  } catch {
    return { ok: false, error: 'the document could not be read', reason: 'not-a-document' };
  }

  /**
   * ⭐ #245. Link embeds are fetched HERE, before rendering and before the
   * transaction — network, through the SSRF guard, and never in the way: a link
   * that cannot be fetched renders as a plain link and comes back as a note.
   */
  const embeds = await resolveEmbeds(db(), embedUrlsIn(doc));

  // ⚠️ Rendering happens BEFORE the transaction opens. It is pure, it is the
  // slowest step, and holding SQLite's write lock across it would make every
  // other request wait on Shiki.
  let rendered;
  try {
    rendered = await renderPost(doc, { embeds: embeds.views });
  } catch (error) {
    if (error instanceof PublishRejected) {
      return { ok: false, error: error.message, reason: error.reason };
    }
    throw error;
  }

  /**
   * ⛔ #144. savePost refuses a slug left behind by a permanent delete, from
   * inside the transaction. Caught here so it reads as a validation failure
   * rather than a crash - the same shape PublishRejected already has.
   */
  let outcome;
  try {
    outcome = savePost(db(), {
      id: input.id,
      slug: input.slug,
      locale,
      title: input.title.trim(),
      summary: input.summary?.trim() ?? '',
      docJson: doc,
      status: input.status,
      pinned: input.pinned,
      tags,
      category,
      scheduledFor: input.status === 'scheduled' || input.status === 'private' ? input.scheduledFor : null,
      rendered,
    });
  } catch (error) {
    if (error instanceof SlugReserved) {
      return {
        ok: false,
        error: `that slug belonged to a post I deleted permanently — reusing it would send old links to the wrong post`,
        reason: 'slug-reserved',
      };
    }
    if (error instanceof SlugTaken) {
      return { ok: false, error: `${error.message} — choose another`, reason: 'slug-taken' };
    }
    throw error;
  }

  /**
   * ⭐ #118. The social card — BEFORE the purge, so the page the edge fetches next
   * already names the new card in its og:image. Never throws (publish-card.ts).
   */
  const card = await refreshCard(outcome.id, input.title.trim(), outcome.status);
  const cardNotes = card.kind === 'failed' || (card.kind === 'none' && outcome.status === 'published') ? [card.reason] : [];
  // ⭐ #349. And the Chinese one: publishing the post can be what makes its translation public.
  for (const other of publicLocales(db(), outcome.id)) {
    if (other === DEFAULT_LOCALE) continue;
    const theirs = await refreshTranslationCard(db(), outcome.id, other);
    if (theirs?.url === null) cardNotes.push(`the Chinese one: ${theirs.reason}`);
  }

  /**
   * ⛔ The post is committed by now, and purgeCloudflare() never throws. A purge
   * failure costs up to one hour of stale HTML at the edge; a purge failure that
   * unwound this function would report that publishing failed when it had not,
   * and I would press Publish again on a post that is already live.
   */
  const surfaces = publishSurfaces(outcome, [...new Set([locale, ...publicLocales(db(), outcome.id)])], siteUrl());

  const purge = await purgeCloudflare(surfaces);

  return {
    ok: true,
    id: outcome.id,
    slug: outcome.slug,
    status: outcome.status,
    url: localePath(locale, `/posts/${outcome.slug}`),
    purgeFailures: purge.failures,
    ...(cardNotes.length > 0 ? { cardNote: cardNotes.join('; ') } : {}),
    ...(embeds.notes.length > 0 ? { embedNotes: embeds.notes } : {}),
  };
}

/** Makes the card if the title needs one, and stores the result: a url, or null. */
async function refreshCard(id: string, title: string, status: PostStatus): Promise<CardOutcome> {
  const row = db().select({ publishedAt: posts.publishedAt, ogImageUrl: posts.ogImageUrl }).from(posts).where(eq(posts.id, id)).get();
  const card = await ensureCard({ id, title, status, publishedAt: row?.publishedAt ?? null, ogImageUrl: row?.ogImageUrl ?? null });
  if ((row?.ogImageUrl ?? null) !== card.url) {
    db().update(posts).set({ ogImageUrl: card.url }).where(eq(posts.id, id)).run();
  }
  return card;
}

/**
 * ⛔ What a save makes stale at the edge. Pure, so it can be tested — the rest
 * of performPublish reaches for the module-level db() and has no seam.
 *
 * Purged if readers can see the post now OR could before: unpublishing removes
 * it from pages too. And with the tags it had before AND after (ADR-0004 D6) —
 * the page of a tag this save removed still lists the post until it is purged.
 */
export { parseTags };

export function publishSurfaces(outcome: PublishOutcome, locales: string[], site: string): string[] {
  if (outcome.status !== 'published' && !outcome.wasPublished) return [];
  const urls = surfacesFor(
    {
      slug: outcome.slug,
      locales,
      tagSlugs: [...new Set([...outcome.tagSlugs.before, ...outcome.tagSlugs.after])],
      categorySlugs: [...new Set([outcome.categorySlugs.before, outcome.categorySlugs.after])],
      folderSlugs: outcome.folderSlugs,
    },
    site,
  );
  /**
   * ⛔ #271. A slug changed by an edit: the OLD url is still in the edge cache,
   * serving the post for up to an hour before it 404s (#154: no redirects). Only
   * when that url was public — a draft's old slug was never cached.
   */
  if (outcome.previousSlug && outcome.wasPublished) {
    for (const locale of locales) urls.push(`${site.replace(/\/+$/, '')}${localePath(locale, `/posts/${outcome.previousSlug}`)}`);
  }
  return [...new Set(urls)].sort();
}
