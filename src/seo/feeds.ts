import { HTML_LANG, WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { canonicalFor } from './metadata';
import { AUTHOR_NAME, SITE_NAME } from './jsonLd';
import type { PostListItem } from '@/db/queries/posts';

/**
 * RSS 2.0 and Atom 1.0 (#119).
 *
 * ⭐ #349. One pair for each language: a subscriber gets the one they chose, and no other.
 */

export interface FeedPost extends PostListItem {
  html: string;
}

/**
 * ⛔ XML escaping, which is NOT the HTML escaping in render/publish.ts.
 *
 * ⚠️ THE THING THAT LOOKS LIKE A BUG AND IS NOT. A post's `html` column is
 * already HTML-escaped: it contains `&amp;` where the author typed `&`. Running
 * this over it produces `&amp;amp;`, and that is **correct**. A reader parses
 * the XML once, which turns `&amp;amp;` back into `&amp;`, and then renders that
 * as HTML, which shows `&`. Un-escaping it "to fix the double ampersand" breaks
 * the feed for every reader.
 *
 * ⛔ Apostrophes are escaped too. They are legal in XML text but not inside a
 * single-quoted attribute, and one function used in both places is one fewer
 * thing to get wrong.
 */
export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * ⚠️ RSS wants RFC-822 and Atom wants RFC-3339. They are different formats, and
 * a feed carrying the wrong one does not fail - it sorts wrongly in a reader,
 * which is the kind of thing noticed months later.
 */
export function rfc822(seconds: number): string {
  return new Date(seconds * 1000).toUTCString();
}

export function rfc3339(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

const dateOf = (post: FeedPost): number => post.publishedAt ?? post.updatedAt;

export function buildRss(posts: FeedPost[], origin: string, locale: Locale = 'en'): string {
  const { tagline } = WORDS[locale];
  const home = canonicalFor(origin, locale, '/');
  const self = canonicalFor(origin, locale, '/rss.xml');
  const newest = posts.length > 0 ? dateOf(posts[0]!) : Math.floor(Date.now() / 1000);

  const items = posts
    .map((post) => {
      const url = canonicalFor(origin, locale, `/posts/${post.slug}`);
      return `    <item>
      <title>${escapeXml(post.title)}</title>
      <link>${escapeXml(url)}</link>
      <guid isPermaLink="true">${escapeXml(url)}</guid>
      <pubDate>${rfc822(dateOf(post))}</pubDate>
      <description>${escapeXml(post.summary ?? tagline)}</description>
      <content:encoded>${escapeXml(post.html)}</content:encoded>
    </item>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>${escapeXml(SITE_NAME)}</title>
    <link>${escapeXml(home)}</link>
    <description>${escapeXml(tagline)}</description>
    <language>${HTML_LANG[locale]}</language>
    <lastBuildDate>${rfc822(newest)}</lastBuildDate>
    <atom:link href="${escapeXml(self)}" rel="self" type="application/rss+xml"/>
${items}
  </channel>
</rss>
`;
}

export function buildAtom(posts: FeedPost[], origin: string, locale: Locale = 'en'): string {
  const { tagline } = WORDS[locale];
  const home = canonicalFor(origin, locale, '/');
  const self = canonicalFor(origin, locale, '/atom.xml');
  const newest = posts.length > 0 ? dateOf(posts[0]!) : Math.floor(Date.now() / 1000);

  const entries = posts
    .map((post) => {
      const url = canonicalFor(origin, locale, `/posts/${post.slug}`);
      return `  <entry>
    <title>${escapeXml(post.title)}</title>
    <link href="${escapeXml(url)}"/>
    <id>${escapeXml(url)}</id>
    <published>${rfc3339(dateOf(post))}</published>
    <updated>${rfc3339(post.updatedAt)}</updated>
    <summary>${escapeXml(post.summary ?? tagline)}</summary>
    <content type="html">${escapeXml(post.html)}</content>
  </entry>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${HTML_LANG[locale]}">
  <title>${escapeXml(SITE_NAME)}</title>
  <link href="${escapeXml(home)}"/>
  <link href="${escapeXml(self)}" rel="self" type="application/atom+xml"/>
  <id>${escapeXml(home)}</id>
  <updated>${rfc3339(newest)}</updated>
  <author><name>${escapeXml(AUTHOR_NAME)}</name></author>
${entries}
</feed>
`;
}
