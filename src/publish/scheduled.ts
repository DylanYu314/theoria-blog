import { and, asc, eq, inArray, lte } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { posts, postTranslations } from '@/db/schema';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import { performPublish } from './perform';

/**
 * ⭐ #318. Publishes every scheduled post whose time has come. Run every minute by the
 * job runner inside the container (#288).
 *
 * ⛔ Through performPublish — the SAME path a click takes — so the html, the palette, the
 * card, the embeds and the purges are exactly what pressing Publish would have made.
 * And never a rebuild or a deploy: the first of the two things never traded away.
 *
 * ⚠️ Tags, category and pinning are omitted on purpose: omitted means "leave them as they
 * are" in performPublish, so publishing on time changes nothing but the status.
 *
 * ⛔ A post that cannot be published THROWS, after trying the rest: the runner marks the
 * job failed, retries it, and /api/health counts it. A scheduled post that silently never
 * appears is the failure #104 was about.
 */
export async function publishDueScheduled(db: Db, now: number): Promise<string[]> {
  const due = db
    .select({
      id: posts.id,
      slug: posts.slug,
      title: postTranslations.title,
      summary: postTranslations.summary,
      docJson: postTranslations.docJson,
    })
    .from(posts)
    .innerJoin(postTranslations, and(eq(postTranslations.postId, posts.id), eq(postTranslations.locale, DEFAULT_LOCALE)))
    // ⭐ #409. A private post with a date opens here too. ⛔ One with none has NULL, which is never <= now.
    .where(and(inArray(posts.status, ['scheduled', 'private']), lte(posts.scheduledFor, now)))
    .orderBy(asc(posts.scheduledFor))
    .all();

  const published: string[] = [];
  const failures: string[] = [];
  for (const post of due) {
    const result = await performPublish({
      id: post.id,
      slug: post.slug,
      title: post.title,
      summary: post.summary ?? '',
      docJson: post.docJson,
      status: 'published',
    });
    if (result.ok) published.push(post.slug);
    else failures.push(`${post.slug}: ${result.error}`);
  }
  if (failures.length > 0) throw new Error(`could not publish on schedule — ${failures.join('; ')}`);
  return published;
}
