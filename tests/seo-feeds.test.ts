import { describe, expect, it } from 'vitest';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { buildAtom, buildRss, escapeXml, rfc3339, rfc822 } from '../src/seo/feeds';
import { SITE_DESCRIPTION } from '../src/seo/metadata';
import type { FeedPost } from '../src/seo/feeds';

/** ⭐ Issue #119. */

const ORIGIN = 'https://blog.yoursite.example';

const post = (over: Partial<FeedPost> = {}): FeedPost => ({
  slug: 'a-post',
  title: 'A post about SQLite',
  summary: 'What WAL mode is for.',
  wordCount: 400,
  readingSeconds: 60,
  publishedAt: 1_760_000_000,
  updatedAt: 1_770_000_000,
  pinned: false,
  html: '<p>Body text.</p>',
  ...over,
});

const parse = (xml: string) =>
  new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@' }).parse(xml);

describe('both feeds parse as XML', () => {
  it('⛔ RSS is well-formed', () => {
    expect(XMLValidator.validate(buildRss([post()], ORIGIN))).toBe(true);
  });

  it('⛔ Atom is well-formed', () => {
    expect(XMLValidator.validate(buildAtom([post()], ORIGIN))).toBe(true);
  });

  it('⚠️ a hostile title cannot break the document', () => {
    // A title is author-supplied text going into XML, and the escaping rules
    // are not HTML's.
    const evil = `</title><script>alert('x')</script> & <b>"quoted"</b>`;
    for (const xml of [buildRss([post({ title: evil })], ORIGIN), buildAtom([post({ title: evil })], ORIGIN)]) {
      expect(XMLValidator.validate(xml)).toBe(true);
      // ⭐ THE CONTROL: the title survives, escaped, rather than being dropped.
      expect(parse(xml as string)).toBeDefined();
      expect(xml).toContain('&lt;script&gt;');
    }
  });
});

describe('escapeXml', () => {
  it('⭐ double-escaping already-escaped HTML is CORRECT, not a bug', () => {
    // A post's html column already contains &amp; where the author typed &.
    // Escaping again gives &amp;amp;. A reader parses the XML once (getting
    // back &amp;) then renders it as HTML (showing &). "Fixing" this breaks
    // every reader.
    expect(escapeXml('<p>Tom &amp; Jerry</p>')).toBe(
      '&lt;p&gt;Tom &amp;amp; Jerry&lt;/p&gt;',
    );
  });

  it('escapes the five XML characters', () => {
    expect(escapeXml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&apos;');
  });

  it('⛔ ampersand first, or the other escapes get double-escaped', () => {
    // If `<` were replaced before `&`, `&lt;` would become `&amp;lt;`.
    expect(escapeXml('<')).toBe('&lt;');
  });
});

describe('the date formats, which differ', () => {
  it('⚠️ RSS is RFC-822 and Atom is RFC-3339 — and they are NOT the same string', () => {
    const rss = rfc822(1_760_000_000);
    const atom = rfc3339(1_760_000_000);
    expect(rss).toMatch(/GMT$/);
    expect(atom).toMatch(/Z$/);
    // The control: a wrong format does not fail, it sorts wrongly in a reader.
    expect(rss).not.toBe(atom);
  });

  it('⛔ the ITEM carries its own format — not merely the document somewhere', () => {
    /**
     * ⚠️ This test used to be `expect(buildRss(...)).toContain(rfc822(...))`,
     * and swapping the item's pubDate to RFC-3339 did NOT turn it red: the
     * channel-level <lastBuildDate> is RFC-822 of the same timestamp, so the
     * string was present either way. The right occurrence of the right word,
     * in the wrong element. Parse and read the field.
     */
    const rss = parse(buildRss([post()], ORIGIN)) as {
      rss: { channel: { item: { pubDate: string }; lastBuildDate: string } };
    };
    expect(rss.rss.channel.item.pubDate).toBe(rfc822(1_760_000_000));

    const atom = parse(buildAtom([post()], ORIGIN)) as {
      feed: { entry: { published: string; updated: string }; updated: string };
    };
    expect(atom.feed.entry.published).toBe(rfc3339(1_760_000_000));
    expect(atom.feed.entry.updated).toBe(rfc3339(1_770_000_000));
  });
});

describe('feed contents', () => {
  it('carries the post, with an absolute permalink', () => {
    const feed = parse(buildRss([post()], ORIGIN)) as {
      rss: { channel: { item: { title: string; link: string; guid: { '#text': string } } } };
    };
    const item = feed.rss.channel.item;
    expect(item.title).toBe('A post about SQLite');
    expect(item.link).toBe(`${ORIGIN}/posts/a-post`);
    expect(String(item.guid['#text'] ?? item.guid)).toContain(ORIGIN);
  });

  it('⚠️ a post with no summary falls back to the site description', () => {
    /**
     * ⚠️ This test used to assert only `not.toContain('undefined')`, and
     * deleting the fallback did NOT turn it red — the break emitted `null`,
     * which is not the string "undefined". The name promised more than it
     * checked. Assert the POSITIVE value.
     */
    const rss = parse(buildRss([post({ summary: null })], ORIGIN)) as {
      rss: { channel: { item: { description: string } } };
    };
    expect(rss.rss.channel.item.description).toBe(SITE_DESCRIPTION);

    const atom = parse(buildAtom([post({ summary: null })], ORIGIN)) as {
      feed: { entry: { summary: string } };
    };
    expect(atom.feed.entry.summary).toBe(SITE_DESCRIPTION);

    for (const xml of [buildRss([post({ summary: null })], ORIGIN), buildAtom([post({ summary: null })], ORIGIN)]) {
      expect(xml).not.toContain('undefined');
      expect(xml).not.toContain('>null<');
    }
  });

  it('⛔ an empty corpus still produces a valid feed', () => {
    // A site with no posts has a feed with no items, not a broken document.
    for (const xml of [buildRss([], ORIGIN), buildAtom([], ORIGIN)]) {
      expect(XMLValidator.validate(xml)).toBe(true);
    }
  });

  it('⚠️ the self link points at the right feed in each', () => {
    expect(buildRss([post()], ORIGIN)).toContain(`${ORIGIN}/rss.xml`);
    expect(buildAtom([post()], ORIGIN)).toContain(`${ORIGIN}/atom.xml`);
    // The control: they are not the same URL, which a copy-paste would make.
    expect(buildAtom([post()], ORIGIN)).not.toContain('/rss.xml');
  });
});
