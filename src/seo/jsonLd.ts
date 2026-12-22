import { SITE } from '@/site';
import { asLocale, HTML_LANG } from '@/i18n/words';
import { localePath } from '@/publish/surfaces';
import type { PublicPost } from '@/db/queries/posts';

/**
 * JSON-LD for the public pages (#115).
 *
 * ⭐ Part 5, point 3: use my full name **identically** in the title, the Person
 * JSON-LD, About, and my GitHub/LinkedIn display names — inconsistent spellings
 * split the signal. That makes it a constant rather than a note, so the two
 * places cannot drift apart.
 */
export const AUTHOR_NAME = SITE.author;
export const SITE_NAME = SITE.name;

/**
 * ⛔ JSON-LD goes inside a <script>, so the ONE character that matters is `<`.
 * A post titled `</script><img onerror=…>` would otherwise close the block and
 * run. `JSON.stringify` does not escape it — it is legal JSON and lethal HTML.
 *
 * ⚠️ Escaping `<` is enough on its own, but `>` and `&` cost nothing and stop me
 * having to re-derive that argument in a year.
 */
export function serialiseJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

export function personJsonLd(origin: string): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Person',
    name: AUTHOR_NAME,
    url: origin,
  };
}

/** ⚠️ Seconds to ISO-8601. The database stores unix seconds, not milliseconds. */
function iso(seconds: number | null): string | undefined {
  return seconds ? new Date(seconds * 1000).toISOString() : undefined;
}

export function blogPostingJsonLd(post: PublicPost, origin: string): Record<string, unknown> {
  const url = `${origin}${localePath(post.locale, `/posts/${post.slug}`)}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.summary ?? undefined,
    datePublished: iso(post.publishedAt),
    // ⚠️ dateModified matters for a blog that gets edited: without it a crawler
    // has only the original date and treats a rewritten post as stale.
    dateModified: iso(post.updatedAt ?? post.publishedAt),
    wordCount: post.wordCount,
    inLanguage: HTML_LANG[asLocale(post.locale)],
    url,
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    author: { '@type': 'Person', name: AUTHOR_NAME, url: origin },
    publisher: { '@type': 'Person', name: AUTHOR_NAME, url: origin },
  };
}
