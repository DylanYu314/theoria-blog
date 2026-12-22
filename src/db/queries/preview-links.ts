import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, gt, isNull, ne } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { Db } from '@/db/client';
import { posts, postTranslations, previewLinks } from '@/db/schema';
import { DEFAULT_LOCALE } from '@/publish/surfaces';

/**
 * ⭐ #319. A link that lets someone read a post before it is published.
 *
 * ⛔ The token is 32 random bytes, shown once and stored only as its SHA-256. A
 * database copy holds no working link, and checking a token is one indexed lookup of
 * its hash — nothing compares secret strings character by character.
 *
 * Every refusal — a wrong token, a revoked one, an expired one, a deleted post — is the
 * same `null`, so the page answers all of them with the same 404.
 */

export const PREVIEW_TTL_SECONDS = 7 * 86_400;
/** 32 bytes of base64url, no padding. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface CreatedPreviewLink {
  id: string;
  /** Shown once. Never stored. */
  token: string;
  expiresAt: number;
}

export function createPreviewLink(db: Db, postId: string, now: number, ttl = PREVIEW_TTL_SECONDS): CreatedPreviewLink | null {
  // ⛔ #409. A private post is for me: there is no link to give anybody.
  const post = db.select({ id: posts.id }).from(posts).where(and(eq(posts.id, postId), ne(posts.status, 'private'))).get();
  if (!post) return null;
  const token = randomBytes(32).toString('base64url');
  const id = ulid();
  db.insert(previewLinks).values({ id, postId, tokenHash: hashToken(token), createdAt: now, expiresAt: now + ttl }).run();
  return { id, token, expiresAt: now + ttl };
}

export interface PreviewLinkRow {
  id: string;
  createdAt: number;
  expiresAt: number;
}

/** The links that still work, newest first. */
/** `now` defaults to the clock here, so a page can call this without reading the clock while it renders. */
export function activePreviewLinks(db: Db, postId: string, now: number = Math.floor(Date.now() / 1000)): PreviewLinkRow[] {
  return db
    .select({ id: previewLinks.id, createdAt: previewLinks.createdAt, expiresAt: previewLinks.expiresAt })
    .from(previewLinks)
    .where(and(eq(previewLinks.postId, postId), isNull(previewLinks.revokedAt), gt(previewLinks.expiresAt, now)))
    .orderBy(desc(previewLinks.createdAt), desc(previewLinks.id))
    .all();
}

export function revokePreviewLink(db: Db, id: string, now: number): boolean {
  return db.update(previewLinks).set({ revokedAt: now }).where(and(eq(previewLinks.id, id), isNull(previewLinks.revokedAt))).run().changes === 1;
}

export interface PreviewPost {
  title: string;
  summary: string | null;
  html: string;
  status: string;
  wordCount: number;
  readingSeconds: number;
  tocJson: string | null;
}

/** The post a token opens, whatever its status but private — or `null` for every kind of refusal. */
export function resolvePreview(
  db: Db,
  token: string,
  now: number = Math.floor(Date.now() / 1000),
  locale: string = DEFAULT_LOCALE,
): PreviewPost | null {
  if (!TOKEN_PATTERN.test(token)) return null;
  const row = db
    .select({
      title: postTranslations.title,
      summary: postTranslations.summary,
      html: postTranslations.html,
      status: posts.status,
      wordCount: postTranslations.wordCount,
      readingSeconds: postTranslations.readingSeconds,
      tocJson: postTranslations.tocJson,
    })
    .from(previewLinks)
    .innerJoin(posts, eq(posts.id, previewLinks.postId))
    .innerJoin(postTranslations, and(eq(postTranslations.postId, posts.id), eq(postTranslations.locale, locale)))
    // ⭐ #320. A post in Trash is not previewable: the link refuses like any other refusal.
    // ⛔ #409. Nor a private one, even by a link made while it was a draft.
    .where(and(eq(previewLinks.tokenHash, hashToken(token)), isNull(previewLinks.revokedAt), gt(previewLinks.expiresAt, now), isNull(posts.trashedAt), ne(posts.status, 'private')))
    .get();
  return row ?? null;
}
