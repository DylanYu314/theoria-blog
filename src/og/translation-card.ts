import { and, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { readable } from '@/db/queries/readable';
import { posts, postTranslations } from '@/db/schema';
import { asLocale } from '@/i18n/words';
import { ensureCard } from './publish-card';
import type { CardDeps, CardOutcome } from './publish-card';

/**
 * ⭐ #349. The social card of a translation, made when it becomes public.
 *
 * ⛔ `null`, and nothing drawn, for one no reader can open: a card is a file at a public url
 * with the title on it. ⛔ Before the purge, for the reason performPublish gives.
 */
export async function refreshTranslationCard(db: Db, postId: string, locale: string, deps: CardDeps = {}): Promise<CardOutcome | null> {
  const row = db
    .select({ id: postTranslations.id, title: postTranslations.title, ogImageUrl: postTranslations.ogImageUrl, publishedAt: posts.publishedAt })
    .from(postTranslations)
    .innerJoin(posts, eq(posts.id, postTranslations.postId))
    .where(and(eq(posts.id, postId), readable(locale)))
    .get();
  if (!row) return null;
  const card = await ensureCard({ id: postId, title: row.title, status: 'published', publishedAt: row.publishedAt, ogImageUrl: row.ogImageUrl, locale: asLocale(locale) }, deps);
  // ⛔ Only while the title is still the one that was drawn: an upload takes a second, and a
  // review finished meanwhile has stored the newer card already.
  if (card.url !== row.ogImageUrl) {
    db.update(postTranslations)
      .set({ ogImageUrl: card.url })
      .where(and(eq(postTranslations.id, row.id), eq(postTranslations.title, row.title)))
      .run();
  }
  return card;
}
