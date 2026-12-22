import { db } from '@/db/client';
import { listPostsForFeed } from '@/db/queries/posts';
import { origin as siteOrigin } from '@/auth/webauthn';
import type { Locale } from '@/i18n/words';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import { buildAtom, buildRss } from './feeds';

const KINDS = { rss: [buildRss, 'application/rss+xml'], atom: [buildAtom, 'application/atom+xml'] } as const;

/** What the four feed urls answer. */
export function feedResponse(kind: keyof typeof KINDS, locale: Locale): Response {
  const posts = listPostsForFeed(db(), locale);
  // ⛔ #348. Until I have read a first translation there is no Chinese site, and no feed of it.
  if (posts.length === 0 && locale !== DEFAULT_LOCALE) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  const [build, type] = KINDS[kind];
  return new Response(build(posts, siteOrigin(), locale), {
    headers: {
      'content-type': `${type}; charset=utf-8`,
      // ⚠️ An hour, matching the edge TTL Part 10 item 3 asks for. Not a year:
      // the stale-for-a-year incident was an s-maxage nobody chose.
      'cache-control': 'public, max-age=0, s-maxage=3600',
    },
  });
}
