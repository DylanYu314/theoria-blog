/**
 * ⭐ Every URL that shows this post and therefore goes stale when it changes.
 *
 * ⛔ Cloudflare's free plan has NO cache-tag purge - only purge by URL. So a
 * surface missing from this list serves stale content for a full edge TTL, and
 * nothing anywhere reports it. That is the reason the HTML edge TTL is one hour
 * rather than one year: this function is the kind of thing that is wrong
 * eventually, and an hour is the blast radius I am willing to accept for it.
 */

import { categoryPath, folderPath, tagPath } from '@/lib/taxonomy-slug';

export const DEFAULT_LOCALE = 'en';

/**
 * ⚠️ The default locale is unprefixed - `/posts/x`, not `/en/posts/x` - and
 * every other locale is prefixed. Phase 6 adds `/zh`, which is why the plan
 * calls it "`/zh` routing" rather than "`/en` and `/zh` routing".
 */
export function localePath(locale: string, path: string): string {
  const suffix = path === '/' ? '' : path;
  return locale === DEFAULT_LOCALE ? suffix || '/' : `/${locale}${suffix}`;
}

export interface PostSurfaces {
  slug: string;
  /** Locales this post is actually visible in - not every locale that exists. */
  locales: string[];
  tagSlugs?: string[];
  /** ⭐ #242. Before AND after a save, so both are purged (ADR-0004 D6). */
  categorySlugs?: (string | null)[];
  /** ⭐ #218. Each folder page lists it, and the folder index counts it. */
  folderSlugs?: string[];
  seriesSlug?: string | null;
}

/**
 * Returns absolute URLs, sorted and deduplicated.
 *
 * ⚠️ Absolute, because that is what Cloudflare's purge API takes. Returning
 * paths and joining them at the call site would put the origin in two places.
 */
export function surfacesFor(post: PostSurfaces, siteUrl: string): string[] {
  const origin = siteUrl.replace(/\/+$/, '');
  const urls = new Set<string>();
  const add = (path: string) => urls.add(`${origin}${path}`);

  for (const locale of post.locales) {
    // The post itself.
    add(localePath(locale, `/posts/${post.slug}`));
    // The home page, which lists it.
    add(localePath(locale, '/'));
    // ⭐ #244. The archive, which lists every published post.
    add(localePath(locale, '/archive'));

    for (const tag of post.tagSlugs ?? []) add(localePath(locale, tagPath(tag)));
    for (const category of post.categorySlugs ?? []) {
      if (category) add(localePath(locale, categoryPath(category)));
    }
    // ⭐ #305. The two indexes count posts, so they change with it.
    if (post.tagSlugs?.length) add(localePath(locale, '/tags'));
    if (post.categorySlugs?.some((slug) => slug)) add(localePath(locale, '/categories'));
    for (const folder of post.folderSlugs ?? []) add(localePath(locale, folderPath(folder)));
    if (post.folderSlugs?.length) add(localePath(locale, '/folders'));
    // ⭐ #349. Each language's own feeds.
    // ⛔ #256. `/rss.xml`, which is where it is served. This said `/feed.xml` once — a url that
    // has never existed — so every publish purged a 404 and left the real feed at the edge.
    add(localePath(locale, '/rss.xml'));
    add(localePath(locale, '/atom.xml'));
    if (post.seriesSlug) add(localePath(locale, `/series/${post.seriesSlug}`));
  }

  // ⚠️ Not per-locale: one sitemap names the pages of every language.
  add('/sitemap.xml');

  /**
   * ⛔ #149. The generated palette, because PUBLISHING CAN CHANGE IT.
   *
   * Its url carries a hash of its own bytes, so a reader who fetches the new url
   * gets the new file — but the edge may hold the OLD url's response, and the
   * pages that reference it are being purged right here. Purging both keeps the
   * two in step.
   *
   * ⚠️ Purging an unversioned url purges every query string with it in
   * Cloudflare's model, which is what makes one entry enough.
   */
  add('/palette.css');

  return [...urls].sort();
}

/**
 * ⭐ #218. What a folder save or delete makes stale: its page, the index, the
 * archive (which links to the index), and the bare page of each published post
 * whose membership changed (it lists its folders).
 *
 * ⛔ Deliberately NOT `/posts/<slug>?folder=<folder>`. The edge never holds those —
 * src/proxy.ts refuses them a public cache header — because Cloudflare keys the
 * cache on the query string, and a reorder would otherwise have to purge every
 * member's in-folder view, or leave them all pointing at the old next.
 */
export function folderSurfaces(
  folder: { slug: string; postSlugs: string[] },
  siteUrl: string,
  locale: string = DEFAULT_LOCALE,
): string[] {
  const origin = siteUrl.replace(/\/+$/, '');
  const urls = new Set<string>([
    `${origin}${localePath(locale, folderPath(folder.slug))}`,
    `${origin}${localePath(locale, '/folders')}`,
    // the archive links to /folders only while a folder has a published post
    `${origin}${localePath(locale, '/archive')}`,
  ]);
  for (const slug of folder.postSlugs) urls.add(`${origin}${localePath(locale, `/posts/${slug}`)}`);
  return [...urls].sort();
}
