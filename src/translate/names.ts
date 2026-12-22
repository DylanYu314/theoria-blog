import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { categorySlugFor } from '@/db/queries/categories';
import { folderSlugsFor } from '@/db/queries/folders';
import { saveNames, type NameEntry } from '@/db/queries/names';
import { readable } from '@/db/queries/readable';
import { tagSlugsFor } from '@/db/queries/tags';
import { posts, postTranslations } from '@/db/schema';
import { purgeCloudflare } from '@/lib/cloudflare';
import { siteUrl } from '@/publish/perform';
import { surfacesFor } from '@/publish/surfaces';
import { TARGET_LOCALE } from './translator';

export type NamesResult = { ok: true; purgeFailures: string[] } | { ok: false; error: string };

/**
 * ⭐ #369. Saves the Chinese names and purges the Chinese pages that show them: those of
 * every post filed under one, not only the post I was on. ⚠️ No English page shows them.
 */
export async function performSaveNames(db: Db, entries: NameEntry[]): Promise<NamesResult> {
  const saved = saveNames(db, TARGET_LOCALE, entries);
  if (!saved.ok) return saved;
  const shown = db
    .select({ id: posts.id, slug: posts.slug })
    .from(posts)
    .innerJoin(postTranslations, eq(postTranslations.postId, posts.id))
    .where(and(inArray(posts.id, saved.postIds), readable(TARGET_LOCALE)))
    .all();
  const urls = shown.flatMap(({ id, slug }) =>
    surfacesFor({ slug, locales: [TARGET_LOCALE], tagSlugs: tagSlugsFor(db, id), categorySlugs: [categorySlugFor(db, id)], folderSlugs: folderSlugsFor(db, id) }, siteUrl()),
  );
  const purge = await purgeCloudflare([...new Set(urls)]);
  return { ok: true, purgeFailures: purge.failures };
}
