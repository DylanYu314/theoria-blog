import { describe, expect, it } from 'vitest';
import {
  SITE_DESCRIPTION,
  canonicalFor,
  hreflangFor,
  homeMetadata,
  postMetadata,
} from '../src/seo/metadata';
import { DEFAULT_LOCALE } from '../src/publish/surfaces';
import type { PublicPost } from '../src/db/queries/posts';

/** ⭐ Issue #117. */

const ORIGIN = 'https://blog.yoursite.example';

const post = (over: Partial<PublicPost> = {}): PublicPost => ({
  id: 'P1',
  slug: 'a-post',
  locale: 'en',
  title: 'A post about SQLite',
  summary: 'What WAL mode is for.',
  html: '<p>hi</p>',
  plainText: 'hi',
  toc: [],
  wordCount: 400,
  readingSeconds: 120,
  publishedAt: 1_760_000_000,
  updatedAt: 1_770_000_000,
  ogImageUrl: null,
  ...over,
});

describe('canonical URLs', () => {
  it('⛔ absolute, and on the canonical host', () => {
    const m = postMetadata({ post: post(), origin: ORIGIN });
    expect(m.alternates.canonical).toBe(`${ORIGIN}/posts/a-post`);
    expect(m.alternates.canonical.startsWith('https://')).toBe(true);
  });

  it('⛔ a query string cannot become part of the canonical', () => {
    // Built from the slug, never from the request URL - so every shared link
    // with a tracking parameter canonicalises to the same page instead of
    // becoming a separate one to a crawler.
    const m = postMetadata({ post: post({ slug: 'a-post' }), origin: ORIGIN });
    expect(m.alternates.canonical).not.toContain('?');
    expect(m.alternates.canonical).toBe(`${ORIGIN}/posts/a-post`);
  });

  it('the home page canonicalises to the origin root', () => {
    expect(homeMetadata(ORIGIN).alternates.canonical).toBe(`${ORIGIN}/`);
  });

  it('canonicalFor uses localePath, so a non-default locale is prefixed', () => {
    expect(canonicalFor(ORIGIN, DEFAULT_LOCALE, '/posts/x')).toBe(`${ORIGIN}/posts/x`);
    expect(canonicalFor(ORIGIN, 'zh', '/posts/x')).toBe(`${ORIGIN}/zh/posts/x`);
  });
});

describe('hreflang', () => {
  it('⛔ THE RULE — a single locale emits NO alternates', () => {
    // ⚠️ Phase 6's verification is that /zh/posts/<slug> 404s until reviewed.
    // An hreflang advertising a 404 tells a crawler to fetch a page I am
    // deliberately hiding.
    expect(hreflangFor(ORIGIN, '/posts/x', ['en'])).toBeUndefined();
    expect(postMetadata({ post: post(), origin: ORIGIN }).alternates.languages).toBeUndefined();
  });

  it('⭐ THE CONTROL — two locales DO emit them, or the rule above is vacuous', () => {
    // Without this, hreflangFor could `return undefined` unconditionally and
    // the rule test would still pass. That is the whole trap.
    const langs = hreflangFor(ORIGIN, '/posts/x', ['en', 'zh']);
    expect(langs).toBeDefined();
    expect(langs!.en).toBe(`${ORIGIN}/posts/x`);
    expect(langs!['zh-Hans']).toBe(`${ORIGIN}/zh/posts/x`);
    expect(langs!['x-default']).toBe(`${ORIGIN}/posts/x`);
  });
});

describe('Open Graph and Twitter', () => {
  it('carries the fields a share preview reads', () => {
    const m = postMetadata({ post: post(), origin: ORIGIN });
    expect(m.openGraph.type).toBe('article');
    expect(m.openGraph.title).toBe('A post about SQLite');
    expect(m.openGraph.url).toBe(`${ORIGIN}/posts/a-post`);
    expect(m.openGraph.publishedTime).toBe(new Date(1_760_000_000 * 1000).toISOString());
    expect(m.openGraph.modifiedTime).toBe(new Date(1_770_000_000 * 1000).toISOString());
  });

  it('⚠️ a post with no summary never renders the string "undefined"', () => {
    const m = postMetadata({ post: post({ summary: null }), origin: ORIGIN });
    expect(m.description).toBe(SITE_DESCRIPTION);
    expect(JSON.stringify(m)).not.toContain('undefined');
  });

  it('⚠️ the twitter card is "summary" until there is an image', () => {
    // summary_large_image with no image renders as a bare link.
    expect(postMetadata({ post: post(), origin: ORIGIN }).twitter.card).toBe('summary');
  });

  it('⭐ and becomes summary_large_image once #118 supplies one', () => {
    const m = postMetadata({ post: post(), origin: ORIGIN, imageUrl: 'https://img.yoursite.example/a.png' });
    expect(m.twitter.card).toBe('summary_large_image');
    expect(m.openGraph.images).toEqual(['https://img.yoursite.example/a.png']);
  });
});
