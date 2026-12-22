import { mediaConfig, MediaNotConfigured, publicUrl, putObject } from '@/media/r2';
import type { MediaConfig } from '@/media/r2';
import { cardDate, cardKey, renderCard, uncoveredCharacters } from './card';
import type { CardInput } from './card';

/**
 * ⭐ #118. Making a post's card at publish, and saying what happened.
 *
 * ⛔ THE RULE: the url stored on a post is the card of its CURRENT title, or nothing.
 * When the card for the current title cannot be made — a character the font lacks,
 * R2 refusing, no R2 at all — the old url is CLEARED, never kept. A preview showing
 * last week's title is worse than the plain link a post with no card gets, because
 * it looks deliberate.
 *
 * ⛔ And it never throws. The post is committed before this runs; a failure here is
 * reported the way a purge failure is, and publishing has still succeeded.
 */

export type CardOutcome =
  /** The stored card already shows this title: nothing drawn, nothing written. */
  | { kind: 'unchanged'; url: string }
  | { kind: 'made'; url: string }
  /** No card, on purpose. `url` is null, so a stale one is cleared. */
  | { kind: 'none'; url: null; reason: string }
  /** No card, because something went wrong. Also clears. */
  | { kind: 'failed'; url: null; reason: string };

export interface CardPost extends CardInput {
  id: string;
  status: string;
  /** What is stored now, to compare against. */
  ogImageUrl: string | null;
}

export interface CardDeps {
  config?: () => MediaConfig;
  render?: (input: CardInput) => Promise<Buffer>;
  put?: (config: MediaConfig, key: string, body: Buffer, contentType: string) => Promise<void>;
}

export async function ensureCard(post: CardPost, deps: CardDeps = {}): Promise<CardOutcome> {
  // ⚠️ A draft has no public page to preview; it gets its card the day it is published.
  if (post.status !== 'published') return { kind: 'none', url: null, reason: 'only a published post has a card' };

  const missing = uncoveredCharacters(post.title + cardDate(post.publishedAt, post.locale));
  if (missing.length > 0) {
    return {
      kind: 'none',
      url: null,
      reason: `the card font has no ${missing.map((ch) => `“${ch}”`).join(' ')}, so this post has no card rather than one with blanks in it`,
    };
  }

  let config: MediaConfig;
  try {
    config = (deps.config ?? mediaConfig)();
  } catch (error) {
    if (error instanceof MediaNotConfigured) return { kind: 'none', url: null, reason: error.message };
    return { kind: 'failed', url: null, reason: messageOf(error) };
  }

  const key = cardKey(post.id, post);
  const url = publicUrl(config, key);
  if (post.ogImageUrl === url) return { kind: 'unchanged', url };

  try {
    const png = await (deps.render ?? renderCard)(post);
    await (deps.put ?? putObject)(config, key, png, 'image/png');
    return { kind: 'made', url };
  } catch (error) {
    // ⛔ Said, with the reason. A fetch that REJECTS and a status that is !ok are
    // different branches (2026-09-18), and both end up here.
    return { kind: 'failed', url: null, reason: messageOf(error) };
  }
}

/**
 * ⛔ With the CAUSE. A fetch that rejects says only "fetch failed"; what went wrong —
 * ECONNREFUSED, a TLS error, a DNS failure — is on `.cause`, and dropping it would
 * hand me a note I could do nothing with.
 */
function messageOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = (error as { cause?: unknown }).cause;
  if (cause instanceof Error) {
    const code = (cause as { code?: unknown }).code;
    return `${error.message}: ${typeof code === 'string' ? `${code} ` : ''}${cause.message}`;
  }
  return error.message;
}
