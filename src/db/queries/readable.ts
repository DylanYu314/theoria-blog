import { and, eq, inArray, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { posts, postTranslations } from '@/db/schema';
import { DEFAULT_LOCALE } from '@/publish/surfaces';

/**
 * ⭐ #344, §2.9. What a reader may see: a published post, in a language a human has read.
 *
 * ⛔ THE ONE PLACE THIS IS DECIDED. Every public query that joins `post_translations`
 * uses it, and a test fails if one writes `status = 'published'` for itself. A machine
 * translation is stored the moment it is made, so this line and nothing else is what
 * keeps it from being public before I have read it.
 *
 * ⛔ `source` counts only in the language I write in. It is the column's DEFAULT, so a
 * translation saved by code that forgot to say `machine` arrives marked `source`. This
 * way forgetting hides it.
 *
 * `stale` is not here because nothing writes it: how far behind a translation is comes
 * from `source_revision_id` (ADR-0005).
 */
export function readable(locale: string): SQL {
  return and(
    eq(posts.status, 'published'),
    eq(postTranslations.locale, locale),
    inArray(postTranslations.translationStatus, locale === DEFAULT_LOCALE ? ['source', 'reviewed', 'human'] : ['reviewed', 'human']),
  )!;
}

/** ⭐ #347. The languages with anything public in them: a folder's pages exist in each. */
export function liveLocales(db: Db): string[] {
  const rows = db
    .selectDistinct({ locale: postTranslations.locale })
    .from(postTranslations)
    .where(inArray(postTranslations.translationStatus, ['reviewed', 'human']))
    .all();
  return [...new Set([DEFAULT_LOCALE, ...rows.map((row) => row.locale)])];
}

/**
 * ⭐ #347. The languages a post's pages exist in, for the purge: a change to the English,
 * its tags or its status changes the Chinese pages that show it too.
 *
 * ⛔ Asked BEFORE a delete, which takes the rows with it.
 */
export function publicLocales(db: Db, postId: string): string[] {
  const others = db
    .select({ locale: postTranslations.locale })
    .from(postTranslations)
    .where(and(eq(postTranslations.postId, postId), inArray(postTranslations.translationStatus, ['reviewed', 'human'])))
    .all()
    .map((row) => row.locale)
    .filter((locale) => locale !== DEFAULT_LOCALE);
  return [DEFAULT_LOCALE, ...others];
}
