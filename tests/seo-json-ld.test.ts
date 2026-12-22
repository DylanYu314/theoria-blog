import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  AUTHOR_NAME,
  SITE_NAME,
  blogPostingJsonLd,
  personJsonLd,
  serialiseJsonLd,
} from '../src/seo/jsonLd';
import type { PublicPost } from '../src/db/queries/posts';

/**
 * ⭐ Issue #115. Part 9's Phase 2 verification is to FETCH a post and grep for
 * the block, because ⚠️ a nonce mistake removes it with no error. These tests
 * cover the part a fetch cannot: that what goes in is correct and cannot break
 * out of the script tag.
 */

const ORIGIN = 'https://blog.yoursite.example';

/**
 * ⚠️ Not Record<string, string>: with noUncheckedIndexedAccess an index read
 * gives `string | undefined`, which `new Date()` refuses. Naming the two fields
 * says what this test is about anyway.
 */
interface Dates {
  datePublished: string;
  dateModified: string;
}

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

describe('serialiseJsonLd', () => {
  it('⛔ THE RULE — a title cannot close the script tag', () => {
    const evil = '</script><img src=x onerror=alert(1)>';
    const out = serialiseJsonLd(blogPostingJsonLd(post({ title: evil }), ORIGIN));

    // ⛔ Not one `<` survives, in any position.
    expect(out).not.toContain('<');
    expect(out).not.toContain('</script');

    // ⭐ THE CONTROL: the title is still THERE, escaped, not dropped. Without
    // this, deleting the headline entirely would pass the assertion above.
    const parsed = JSON.parse(out) as { headline: string };
    expect(parsed.headline).toBe(evil);
  });

  it('⚠️ the output is valid JSON — an invalid block is invisible to every consumer', () => {
    expect(() => JSON.parse(serialiseJsonLd(blogPostingJsonLd(post(), ORIGIN)))).not.toThrow();
  });
});

describe('blogPostingJsonLd', () => {
  it('carries the fields a crawler reads', () => {
    const j = blogPostingJsonLd(post(), ORIGIN) as Record<string, unknown>;
    expect(j['@type']).toBe('BlogPosting');
    expect(j.headline).toBe('A post about SQLite');
    expect(j.url).toBe(`${ORIGIN}/posts/a-post`);
    expect(j.inLanguage).toBe('en');
    expect(j.wordCount).toBe(400);
  });

  it('⭐ datePublished and dateModified are ISO-8601, and they DIFFER for an edited post', () => {
    const j = blogPostingJsonLd(post(), ORIGIN) as unknown as Dates;
    expect(j.datePublished).toBe(new Date(1_760_000_000 * 1000).toISOString());
    expect(j.dateModified).toBe(new Date(1_770_000_000 * 1000).toISOString());
    // ⚠️ The control. If the two were wired to the same column, both assertions
    // above could still pass on a fixture where the dates happened to match.
    expect(j.dateModified).not.toBe(j.datePublished);
  });

  it('⚠️ seconds, not milliseconds — a 1970 date means the unit is wrong', () => {
    const j = blogPostingJsonLd(post(), ORIGIN) as unknown as Dates;
    expect(new Date(j.datePublished).getUTCFullYear()).toBeGreaterThan(2000);
  });

  it('a post with no summary omits description rather than writing "undefined"', () => {
    const j = blogPostingJsonLd(post({ summary: null }), ORIGIN) as Record<string, unknown>;
    expect(j.description).toBeUndefined();
    expect(serialiseJsonLd(j)).not.toContain('undefined');
  });
});

describe('the name, which Part 5 says must be identical everywhere', () => {
  it('⭐ the Person name appears in the site title, so the two cannot drift', () => {
    expect(personJsonLd(ORIGIN).name).toBe(AUTHOR_NAME);
    // Inconsistent spellings split the signal - Part 5, point 3.
    expect(SITE_NAME).toContain(AUTHOR_NAME);
  });

  it('⛔ and the root layout uses that same title', () => {
    // ⚠️ Asserting on the file rather than the constant: the layout could have
    // been written with the string inline, which is exactly the drift this
    // guards against.
    const layout = readFileSync('src/app/(public)/SitePage.tsx', 'utf8');
    expect(layout).toContain('title: SITE_NAME');
  });
});
