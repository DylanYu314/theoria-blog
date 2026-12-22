import { DEFAULT_LOCALE, localePath } from '@/publish/surfaces';
import { asLocale, HTML_LANG, WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { AUTHOR_NAME, SITE_NAME } from './jsonLd';
import type { PublicPost } from '@/db/queries/posts';

/**
 * Canonical URLs, hreflang, Open Graph and Twitter cards (#117).
 *
 * ⛔ URLs are built with `localePath`, the same function `surfacesFor()` uses to
 * decide what to purge. Two ways of spelling a post's URL would eventually
 * disagree, and the one that is wrong would be the one nobody looks at.
 */

export const SITE_DESCRIPTION = WORDS.en.tagline;

/** Open Graph writes a language its own way. */
const OG_LOCALE: Record<Locale, string> = { en: 'en', zh: 'zh_CN' };

export function canonicalFor(origin: string, locale: string, path: string): string {
  return `${origin}${localePath(locale, path)}`;
}

/**
 * ⛔ hreflang is emitted from the locales a post is ACTUALLY visible in, never
 * from the locales that exist in principle.
 *
 * ⚠️ Phase 6's own verification is that `/zh/posts/<slug>` **404s until
 * reviewed**. An hreflang advertising a 404 is worse than no hreflang: it tells
 * a crawler to go and fetch a page I am deliberately hiding.
 *
 * ⭐ #349. Each version names both, itself included: a crawler ignores a pair where only
 * one points at the other. And by its language, `zh-Hans`, not by the `/zh` in the url.
 */
export function hreflangFor(
  origin: string,
  path: string,
  locales: string[],
): Record<string, string> | undefined {
  // One locale is not a set of alternatives - it is just the page.
  if (locales.length < 2) return undefined;

  const languages: Record<string, string> = {};
  for (const locale of locales) languages[HTML_LANG[asLocale(locale)]] = canonicalFor(origin, locale, path);
  languages['x-default'] = canonicalFor(origin, DEFAULT_LOCALE, path);
  return languages;
}

export interface PostMetadataInput {
  post: PublicPost;
  origin: string;
  /** Locales this post is visible in. Defaults to just its own. */
  locales?: string[];
  /** The OG image URL, once #118 generates one. */
  imageUrl?: string;
}

export function postMetadata({ post, origin, locales, imageUrl }: PostMetadataInput) {
  const path = `/posts/${post.slug}`;
  const url = canonicalFor(origin, post.locale, path);

  /**
   * ⚠️ A post with no summary must not produce the string "undefined" in a
   * meta tag, which is the classic and is visible in every share preview. The
   * site description is a truthful fallback; an empty string is not.
   */
  const description = post.summary ?? WORDS[asLocale(post.locale)].tagline;

  return {
    title: post.title,
    description,
    alternates: {
      canonical: url,
      languages: hreflangFor(origin, path, locales ?? [post.locale]),
    },
    openGraph: {
      type: 'article' as const,
      title: post.title,
      description,
      url,
      siteName: SITE_NAME,
      locale: OG_LOCALE[asLocale(post.locale)],
      publishedTime: post.publishedAt
        ? new Date(post.publishedAt * 1000).toISOString()
        : undefined,
      modifiedTime: new Date(post.updatedAt * 1000).toISOString(),
      authors: [AUTHOR_NAME],
      images: imageUrl ? [imageUrl] : undefined,
    },
    twitter: {
      // ⚠️ summary_large_image with no image renders as a bare link. Until #118
      // generates one, the honest card is the small one.
      card: imageUrl ? ('summary_large_image' as const) : ('summary' as const),
      title: post.title,
      description,
      images: imageUrl ? [imageUrl] : undefined,
    },
  };
}

export function homeMetadata(origin: string, locale: Locale = 'en', locales: string[] = [locale]) {
  const description = WORDS[locale].tagline;
  return {
    title: SITE_NAME,
    description,
    alternates: {
      canonical: canonicalFor(origin, locale, '/'),
      languages: hreflangFor(origin, '/', locales),
      /**
       * ⛔ Feed autodiscovery, and it is part of the feature rather than a
       * nicety. A feed nothing points at is a mechanism with no way in, which
       * is this project's most repeated failure - five times so far. This is
       * what makes the browser's and the reader's "find the feed" button work.
       */
      types: {
        'application/rss+xml': canonicalFor(origin, locale, '/rss.xml'),
        'application/atom+xml': canonicalFor(origin, locale, '/atom.xml'),
      },
    },
    openGraph: {
      type: 'website' as const,
      title: SITE_NAME,
      description,
      url: canonicalFor(origin, locale, '/'),
      siteName: SITE_NAME,
      locale: OG_LOCALE[locale],
    },
    twitter: { card: 'summary' as const, title: SITE_NAME, description },
  };
}
