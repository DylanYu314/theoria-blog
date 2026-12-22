import { and, eq } from 'drizzle-orm';
import { isbot } from 'isbot';
import type { Db } from '@/db/client';
import { posts, viewUnique } from '@/db/schema';
import { saltFor, utcDay, visitorHash } from './visitor-hash';

/**
 * ⭐ #289, §2.8. One view of one post, as the beacon reports it.
 *
 * ⛔ What is stored: the day, the post, a hash that means nothing once its salt is gone
 * (visitor-hash.ts), the referring site's HOST, a two-letter country, and whether it
 * looked like a bot. Not the address, not the user agent, not the referring url — which
 * can carry a search query, and so somebody's words.
 */

export interface ViewRequest {
  slug: string;
  /** document.referrer, as the browser reported it. Reduced to a host here. */
  referrer: string | null;
  /** In memory only — see visitor-hash.ts. */
  ip: string;
  userAgent: string;
  /** Cloudflare's CF-IPCountry. */
  country: string | null;
  /** Sec-Fetch-Site. A beacon from the page itself says `same-origin`. */
  fetchSite: string | null;
}

export type Recorded =
  | { recorded: true; isBot: boolean }
  /** Nothing written, and why — the route answers the same way either way. */
  | { recorded: false; reason: 'not-same-origin' | 'not-published' };

/** Two letters, as Cloudflare sends them; `XX` (unknown) and `T1` (Tor) kept as their own buckets. */
export function countryOf(header: string | null): string {
  const code = (header ?? '').trim().toUpperCase();
  return /^[A-Z][A-Z0-9]$/.test(code) ? code : 'XX';
}

/** ⛔ The host and nothing else. A url's path and query can contain personal data. */
export function referrerHost(referrer: string | null): string {
  if (!referrer) return '';
  try {
    const url = new URL(referrer);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.hostname.toLowerCase() : '';
  } catch {
    return '';
  }
}

export function recordView(db: Db, request: ViewRequest, now: number): Recorded {
  // ⛔ §2.7: only the page itself. A beacon from another site — or a script that is not
  // a browser at all — does not say same-origin.
  if (request.fetchSite !== 'same-origin') return { recorded: false, reason: 'not-same-origin' };

  const post = db
    .select({ id: posts.id })
    .from(posts)
    .where(and(eq(posts.slug, request.slug), eq(posts.status, 'published')))
    .get();
  if (!post) return { recorded: false, reason: 'not-published' };

  const day = utcDay(now);
  const isBot = isbot(request.userAgent) || request.userAgent.trim() === '';
  db.insert(viewUnique)
    .values({
      day,
      postId: post.id,
      visitorHash: visitorHash(saltFor(db, day), request.ip, request.userAgent),
      referrerHost: referrerHost(request.referrer),
      country: countryOf(request.country),
      isBot,
      createdAt: now,
    })
    // ⚠️ A reload, or a second tab: the same visitor, post and day. Nothing to do.
    .onConflictDoNothing()
    .run();
  return { recorded: true, isBot };
}
