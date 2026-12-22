import type { PostListItem } from '@/db/queries/posts';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import { canonicalFor, hreflangFor } from './metadata';

/**
 * The sitemap and robots.txt, as pure functions (#116).
 *
 * ⛔ In their own module so tests can read them. `app/sitemap.ts` and
 * `app/robots.ts` are Route Handlers; importing those to test them would drag
 * Next's metadata machinery into vitest for no gain.
 */

export interface SitemapEntry {
  url: string;
  lastModified: Date;
  /** ⭐ #349. The same page in each language it exists in, itself included. */
  alternates?: { languages: Record<string, string> };
}

/**
 * ⛔ #349. `chinese` is what a reader can open in Chinese, from the same query its pages use:
 * a url in here that is a 404 sends a crawler to the thing I have not read yet.
 */
export function buildSitemap(posts: PostListItem[], origin: string, chinese: PostListItem[] = []): SitemapEntry[] {
  const lists: [string, PostListItem[]][] = [[DEFAULT_LOCALE, posts]];
  if (chinese.length > 0) lists.push(['zh', chinese]);
  return lists.flatMap(([locale, own]) => entriesFor(locale, own, lists, origin));
}

function entriesFor(locale: string, posts: PostListItem[], lists: [string, PostListItem[]][], origin: string): SitemapEntry[] {
  const inEach = (path: string, has: (own: PostListItem[]) => boolean) => {
    const languages = hreflangFor(origin, path, lists.filter(([, own]) => has(own)).map(([one]) => one));
    return languages ? { alternates: { languages } } : {};
  };
  const newest = posts.reduce((acc, p) => Math.max(acc, p.updatedAt), 0);

  return [
    // The home page's lastmod is the newest post's, because that is when it
    // last changed - it is a list of posts.
    {
      url: locale === DEFAULT_LOCALE ? origin : canonicalFor(origin, locale, '/'),
      lastModified: new Date((newest || Math.floor(Date.now() / 1000)) * 1000),
      ...inEach('/', () => true),
    },
    ...posts.map((post) => ({
      url: canonicalFor(origin, locale, `/posts/${post.slug}`),
      // ⚠️ updatedAt, not publishedAt. A post I rewrote last week is not
      // unchanged since the day it went up, and lastmod is the field crawlers
      // use to decide whether to come back.
      lastModified: new Date(post.updatedAt * 1000),
      ...inEach(`/posts/${post.slug}`, (own) => own.some((one) => one.slug === post.slug)),
    })),
  ];
}

/**
 * ⚠️ THE LINE THE PLAN SINGLES OUT. Part 5: "a mis-set `Disallow: /` silently
 * de-indexes everything — this needs a test". It is the highest-consequence
 * single line on the site, it fails with no error and no alert, and the delay
 * before anyone notices is measured in weeks of traffic that never arrived.
 *
 * ⛔ `/admin` is deliberately NOT disallowed. Every admin route already answers
 * 404 to anyone without a session, and listing the paths here would publish the
 * route names to every crawler on earth — the same reasoning that makes
 * requireAdmin answer 404 instead of 403. A robots.txt is a public document,
 * not an access control.
 */
export function buildRobots(origin: string) {
  return {
    rules: { userAgent: '*', allow: '/' },
    sitemap: `${origin}/sitemap.xml`,
  };
}
