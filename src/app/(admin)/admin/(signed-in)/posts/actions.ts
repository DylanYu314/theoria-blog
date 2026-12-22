'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/auth/requireAdmin';
import { assertSameOriginHeaders, refusedOrigin } from '@/lib/assertSameOrigin';
import { origin as expectedOrigin } from '@/auth/webauthn';
import { eq } from 'drizzle-orm';
import { db } from '@/db/client';
import { posts } from '@/db/schema';
import { deletePostPermanently } from '@/db/queries/delete-post';
import { restoreFromTrash, trashPost } from '@/db/queries/trash';
import { publicLocales } from '@/db/queries/readable';
import { tagSlugsFor } from '@/db/queries/tags';
import { categorySlugFor } from '@/db/queries/categories';
import { folderSlugsFor } from '@/db/queries/folders';
import { purgeCloudflare } from '@/lib/cloudflare';
import { performPublish, siteUrl } from '@/publish/perform';
import { renderPost, PublishRejected, assertWithinLimits } from '@/render/publish';
import { autosave, discardAutosaves } from '@/db/queries/revisions';
import type { PerformPublishInput, PerformPublishResult } from '@/publish/perform';
import { localePath, surfacesFor, DEFAULT_LOCALE } from '@/publish/surfaces';
import { postStylesheetHref } from '@/render/stylesheet';
import { paletteCss } from '@/render/palette';
import { embedUrlsIn, resolveEmbeds } from '@/embeds/resolve';

/**
 * ⭐ Click Publish → live. §2.3, and rule 1 of the whole project: this never
 * triggers a build or a deploy. Guard 1 (#39) is what makes that permanent
 * rather than remembered.
 *
 * ⛔ requireAdmin() is called HERE, not inside performPublish(). A Server Action
 * is precisely the case Next's own docs warn about - moving one silently
 * removes proxy coverage, and src/proxy.ts cannot see this file at all. Putting
 * the check in the shared core instead is the arrangement that breaks the day
 * someone adds a third caller.
 */

export type PublishActionInput = PerformPublishInput;
export type PublishActionResult = PerformPublishResult;

export async function publishAction(input: PublishActionInput): Promise<PublishActionResult> {
  try {
    assertSameOriginHeaders(await headers(), expectedOrigin());
  } catch (error) {
    return { ok: false, error: refusedOrigin(error) };
  }

  await requireAdmin();

  const result = await performPublish(input);
  if (!result.ok) return result;

  const locale = input.locale ?? DEFAULT_LOCALE;
  for (const path of [localePath(locale, `/posts/${result.slug}`), localePath(locale, '/')]) {
    revalidatePath(path);
  }

  return result;
}

/**
 * ⭐ Archive (#66). `archived` hides a post from readers for the same reason a draft is
 * hidden: every public query asks for `published`. It can always be put back.
 *
 * ⚠️ Deleting is the Trash's (#320), and is a different action on purpose.
 */
export async function setPostStatusAction(
  id: string,
  status: 'draft' | 'published' | 'archived',
): Promise<{ ok: true; status: string } | { ok: false; error: string }> {
  try {
    assertSameOriginHeaders(await headers(), expectedOrigin());
  } catch (error) {
    return { ok: false, error: refusedOrigin(error) };
  }

  await requireAdmin();

  const database = db();
  const existing = database.select().from(posts).where(eq(posts.id, id)).get();
  if (!existing) return { ok: false, error: 'no such post' };

  const now = Math.floor(Date.now() / 1000);

  // ⚠️ publishedAt is stamped the first time a post goes live and never moved.
  // Archiving and restoring must not reorder the archive.
  database
    .update(posts)
    .set({
      status,
      publishedAt: status === 'published' ? (existing.publishedAt ?? now) : existing.publishedAt,
      updatedAt: now,
    })
    .where(eq(posts.id, id))
    .run();

  revalidatePath(localePath(DEFAULT_LOCALE, `/posts/${existing.slug}`));
  revalidatePath(localePath(DEFAULT_LOCALE, '/'));

  /**
   * ⛔ Purge too. Un-publishing a post that the edge has cached leaves it
   * readable for up to an hour at a URL I believe is now private - which is a
   * worse failure than a stale page, because it is the one I would not check.
   */
  /**
   * ⛔ Either direction changes what readers see. This purged only on the way
   * OUT, so restoring an archived post left the home page without it for up to
   * an hour — and neither direction purged the post's tag pages (ADR-0004 D6).
   */
  if (existing.status !== status && (existing.status === 'published' || status === 'published')) {
    const surfaces = surfacesFor(
      {
        slug: existing.slug,
        locales: publicLocales(database, id),
        tagSlugs: tagSlugsFor(database, id),
        categorySlugs: [categorySlugFor(database, id)],
        folderSlugs: folderSlugsFor(database, id),
      },
      siteUrl(),
    );
    await purgeCloudflare(surfaces);
  }

  return { ok: true, status };
}

/**
 * ⛔ PERMANENT DELETE. Issue #144, and the counterpart to archiving above.
 *
 * Archive is the right tool for a post I might want back. This is for one that
 * should never have existed, and it cannot be undone from the admin UI.
 *
 * ⚠️ The only remaining copy afterwards is Litestream's replica in R2, which is
 * a point-in-time replica and not an undo button.
 */
export async function deletePostAction(
  id: string,
): Promise<{ ok: true; slug: string } | { ok: false; error: string }> {
  try {
    assertSameOriginHeaders(await headers(), expectedOrigin());
  } catch (error) {
    return { ok: false, error: refusedOrigin(error) };
  }

  await requireAdmin();

  const locales = publicLocales(db(), id);
  const deleted = deletePostPermanently(db(), id);
  if (!deleted) return { ok: false, error: 'no such post' };

  revalidatePath(localePath(DEFAULT_LOCALE, `/posts/${deleted.slug}`));
  revalidatePath(localePath(DEFAULT_LOCALE, '/'));

  /**
   * ⛔ Purge, for the same reason unpublishing does - and more urgently. A
   * deleted post still sitting in the edge cache is readable at a URL that no
   * longer exists anywhere, for up to an hour, and it is the copy I would never
   * think to check.
   *
   * ⚠️ Only when it had actually been published. Purging a URL the edge has
   * never held spends a purge call to accomplish nothing.
   */
  if (deleted.wasPublished) {
    const surfaces = surfacesFor(
      {
        slug: deleted.slug,
        locales,
        tagSlugs: deleted.tagSlugs,
        categorySlugs: [deleted.categorySlug ?? null],
        folderSlugs: deleted.folderSlugs,
      },
      siteUrl(),
    );
    await purgeCloudflare(surfaces);
  }

  return { ok: true, slug: deleted.slug };
}

/**
 * ⭐ What this post will actually look like once published. Issue #69.
 *
 * ⛔ It renders through `renderPost()` - the SAME function publishing uses - and
 * that is the whole point. A preview backed by a second implementation would
 * agree with itself and disagree with reality, which is worse than no preview:
 * I would trust it.
 *
 * ⚠️ This is not a live preview pane. The editor already IS the preview, which
 * is what WYSIWYG means. What the editor cannot show is what publish-time
 * rendering CHANGES - Shiki highlighting, sanitisation, inline styles becoming
 * classes, the anchors the table of contents will use. That is what this shows.
 */
export async function previewAction(
  docJson: string,
): Promise<
  | {
      ok: true;
      html: string;
      wordCount: number;
      readingSeconds: number;
      headings: number;
      /**
       * ⭐ #141. The url of the stylesheet a READER gets, handed to the preview
       * iframe so it renders with the same css as the published page.
       *
       * ⛔ Returned from the server rather than built in the browser, because
       * `GIT_SHA` is a server env var. Reading it client-side would silently
       * produce `?v=unknown` on every preview and I would never know.
       */
      styleHref: string;
      /**
       * ⭐ #149. The rules for THIS document's colours and sizes.
       *
       * ⛔ A colour I have just picked is not in the generated palette yet —
       * nothing is recorded until the post is saved — so linking palette.css
       * would show me the new colour as no colour at all, in the one screen
       * whose entire job is showing me what the published page looks like.
       *
       * ⚠️ Generated by the SAME function that generates the served file, so
       * the preview cannot show me a rule the published page will not have.
       */
      paletteCss: string;
    }
  | { ok: false; error: string; reason?: string }
> {
  try {
    assertSameOriginHeaders(await headers(), expectedOrigin());
  } catch (error) {
    return { ok: false, error: refusedOrigin(error) };
  }

  await requireAdmin();

  let doc: unknown;
  try {
    doc = JSON.parse(docJson);
  } catch {
    return { ok: false, error: 'the document could not be read', reason: 'not-a-document' };
  }

  try {
    // ⭐ #245. The same embeds publishing would show — so the preview IS the page.
    const embeds = await resolveEmbeds(db(), embedUrlsIn(doc));
    const rendered = await renderPost(doc, { embeds: embeds.views });
    return {
      ok: true,
      html: rendered.html,
      wordCount: rendered.wordCount,
      readingSeconds: rendered.readingSeconds,
      headings: rendered.tocJson.length,
      styleHref: postStylesheetHref(),
      paletteCss: paletteCss(rendered.palette),
    };
  } catch (error) {
    /**
     * ⭐ A rejection here is worth MORE than a successful preview, because it is
     * the same rejection publishing would give - found before pressing Publish
     * rather than after.
     */
    if (error instanceof PublishRejected) {
      return { ok: false, error: error.message, reason: error.reason };
    }
    throw error;
  }
}

/**
 * ⭐ #302, part 2. The editor's autosave: an `autosave` revision, and NOTHING else —
 * no html, no search index, no purge. The live post does not move until I press a
 * button (see src/db/queries/revisions.ts).
 *
 * ⛔ The editor shows "autosaved" only from an `ok: true` here, and a refusal names
 * its reason, because a failure that knows what went wrong must say it.
 */
export type AutosaveActionResult = { ok: true; written: boolean; at: number } | { ok: false; error: string };

export async function autosaveAction(input: {
  id: string;
  title: string;
  summary: string;
  /**
   * ⛔ A STRING, exactly as publishAction sends `docJson`. My first version passed the
   * editor's object, and the server-action serialisation dropped every `attrs` on the
   * way: an autosaved heading arrived with no level, became a level 1 on restore, and
   * the save refused it. Measured under `next start`; no unit test could see it,
   * because they mock this function.
   */
  docJson: string;
}): Promise<AutosaveActionResult> {
  try {
    assertSameOriginHeaders(await headers(), expectedOrigin());
  } catch (error) {
    return { ok: false, error: refusedOrigin(error) };
  }
  await requireAdmin();

  if (
    typeof input.id !== 'string' ||
    typeof input.title !== 'string' ||
    typeof input.summary !== 'string' ||
    typeof input.docJson !== 'string'
  ) {
    return { ok: false, error: 'bad request' };
  }
  let doc: unknown;
  try {
    doc = JSON.parse(input.docJson);
    assertWithinLimits(doc);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'not a document' };
  }

  const result = autosave(
    db(),
    // Stored as re-serialised from the parsed value, so it is the same bytes a save writes.
    { postId: input.id, locale: DEFAULT_LOCALE, title: input.title, summary: input.summary, docJson: JSON.stringify(doc) },
    Math.floor(Date.now() / 1000),
  );
  return result.ok ? result : { ok: false, error: 'this post no longer exists' };
}

/** ⭐ #302. "Discard" on the banner: the autosaves made after the last save go. */
export async function discardAutosavesAction(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    assertSameOriginHeaders(await headers(), expectedOrigin());
  } catch (error) {
    return { ok: false, error: refusedOrigin(error) };
  }
  await requireAdmin();
  const post = db().select({ updatedAt: posts.updatedAt }).from(posts).where(eq(posts.id, id)).get();
  if (!post) return { ok: false, error: 'this post no longer exists' };
  discardAutosaves(db(), id, DEFAULT_LOCALE, post.updatedAt);
  return { ok: true };
}

/**
 * ⭐ #320. Delete, the recoverable way: off the site now, restorable for 30 days, then the
 * job deletes it through deletePostPermanently.
 *
 * ⛔ Purged exactly as unpublishing is: a trashed post still in the edge cache would be
 * readable for up to an hour at a url I believe is gone.
 */
export async function trashPostAction(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    assertSameOriginHeaders(await headers(), expectedOrigin());
  } catch (error) {
    return { ok: false, error: refusedOrigin(error) };
  }
  await requireAdmin();

  const trashed = trashPost(db(), id, Math.floor(Date.now() / 1000));
  if (!trashed) return { ok: false, error: 'no such post, or it is already in Trash' };

  revalidatePath(localePath(DEFAULT_LOCALE, `/posts/${trashed.slug}`));
  revalidatePath(localePath(DEFAULT_LOCALE, '/'));
  if (trashed.wasPublished) {
    await purgeCloudflare(
      surfacesFor(
        {
          slug: trashed.slug,
          locales: publicLocales(db(), id),
          tagSlugs: trashed.tagSlugs,
          categorySlugs: [trashed.categorySlug],
          folderSlugs: trashed.folderSlugs,
        },
        siteUrl(),
      ),
    );
  }
  return { ok: true };
}

/** ⭐ #320. Out of Trash, as the draft it is — nothing a reader sees changes, so nothing to purge. */
export async function restoreFromTrashAction(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    assertSameOriginHeaders(await headers(), expectedOrigin());
  } catch (error) {
    return { ok: false, error: refusedOrigin(error) };
  }
  await requireAdmin();
  return restoreFromTrash(db(), id, Math.floor(Date.now() / 1000)) ? { ok: true } : { ok: false, error: 'it is not in Trash' };
}
