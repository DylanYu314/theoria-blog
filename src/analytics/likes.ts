import { randomBytes } from 'node:crypto';
import { and, count, eq, lt } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { likeSalts, likes, posts } from '@/db/schema';
import { visitorHash } from './visitor-hash';

/**
 * ⭐ #290, §2.8. A like: one per visitor, per post, per 30 days — without a cookie and
 * without keeping their address.
 *
 *     visitor_hash = hmac_sha256(salt_for(epoch), ip + '|' + user_agent).slice(0, 16)
 *
 * The same function as a view's (visitor-hash.ts), with its OWN salts: a view's salt
 * lives 48 hours, which would let the same reader like a post again every other day.
 *
 * ⛔ An epoch's salt is deleted when the epoch ENDS (`deleteExpiredLikeSalts`, hourly), so
 * a hash outlives the ability to recompute it by at most an hour. After that the stored
 * rows are a count, and nothing else.
 *
 * ⚠️ What this costs, and I accept it: the same reader can like a post once more in
 * the next epoch. A like that stayed deduplicated forever would need a forever key.
 */

export const LIKE_EPOCH_SECONDS = 30 * 86_400;

export function likeEpoch(now: number): number {
  return Math.floor(now / LIKE_EPOCH_SECONDS);
}

/** The epoch's salt, made on first use. ⚠️ INSERT OR IGNORE then read, so two first likes at once agree. */
export function likeSaltFor(db: Db, epoch: number): string {
  db.insert(likeSalts).values({ epoch, salt: randomBytes(32).toString('hex') }).onConflictDoNothing().run();
  return db.select({ salt: likeSalts.salt }).from(likeSalts).where(eq(likeSalts.epoch, epoch)).get()!.salt;
}

/** The salt if it exists. ⛔ A READ must never create one: asking is not liking. */
function existingSalt(db: Db, epoch: number): string | null {
  return db.select({ salt: likeSalts.salt }).from(likeSalts).where(eq(likeSalts.epoch, epoch)).get()?.salt ?? null;
}

/**
 * Deletes the salt of every epoch that has ENDED. Run hourly by the job runner.
 *
 * ⛔ `<` the current epoch: the current one is still in use, and every earlier one is
 * over. The test pins both edges — the last second of an epoch keeps it, the first
 * second of the next deletes it.
 */
export function deleteExpiredLikeSalts(db: Db, now: number): number {
  return db.delete(likeSalts).where(lt(likeSalts.epoch, likeEpoch(now))).run().changes;
}

export interface LikeRequest {
  slug: string;
  /** In memory only — hashed, never stored. */
  ip: string;
  userAgent: string;
  /** Sec-Fetch-Site. A like from the page itself says `same-origin`. */
  fetchSite: string | null;
}

export interface LikeState {
  count: number;
  /** Whether THIS visitor has liked it this epoch. */
  liked: boolean;
}

export type LikeOutcome =
  | ({ ok: true } & LikeState)
  | { ok: false; reason: 'not-same-origin' | 'not-published' };

function publishedPostId(db: Db, slug: string): string | null {
  return (
    db
      .select({ id: posts.id })
      .from(posts)
      .where(and(eq(posts.slug, slug), eq(posts.status, 'published')))
      .get()?.id ?? null
  );
}

function countFor(db: Db, postId: string): number {
  return db.select({ n: count() }).from(likes).where(eq(likes.postId, postId)).get()!.n;
}

export function likePost(db: Db, request: LikeRequest, now: number): LikeOutcome {
  // ⛔ §2.7: only the page itself.
  if (request.fetchSite !== 'same-origin') return { ok: false, reason: 'not-same-origin' };

  const postId = publishedPostId(db, request.slug);
  if (!postId) return { ok: false, reason: 'not-published' };

  const epoch = likeEpoch(now);
  db.insert(likes)
    .values({ postId, epoch, visitorHash: visitorHash(likeSaltFor(db, epoch), request.ip, request.userAgent), createdAt: now })
    // ⚠️ A second click, a second tab, a replay: the same row. Nothing to do.
    .onConflictDoNothing()
    .run();
  return { ok: true, count: countFor(db, postId), liked: true };
}

/** The count, and whether this visitor has liked it. `null` for anything not published. */
export function likeState(db: Db, request: Omit<LikeRequest, 'fetchSite'>, now: number): LikeState | null {
  const postId = publishedPostId(db, request.slug);
  if (!postId) return null;

  const epoch = likeEpoch(now);
  const salt = existingSalt(db, epoch);
  const liked =
    salt !== null &&
    db
      .select({ postId: likes.postId })
      .from(likes)
      .where(
        and(
          eq(likes.postId, postId),
          eq(likes.epoch, epoch),
          eq(likes.visitorHash, visitorHash(salt, request.ip, request.userAgent)),
        ),
      )
      .get() !== undefined;
  return { count: countFor(db, postId), liked };
}
