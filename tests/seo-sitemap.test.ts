import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildRobots, buildSitemap } from '../src/seo/sitemap';
import type { PostListItem } from '../src/db/queries/posts';

/**
 * ⭐ Issue #116. Part 5 singles out one line: ⚠️ "a mis-set `Disallow: /`
 * silently de-indexes everything — this needs a test".
 */

const ORIGIN = 'https://blog.yoursite.example';

const item = (slug: string, updatedAt: number): PostListItem => ({
  slug,
  title: `Post ${slug}`,
  summary: null,
  wordCount: 100,
  readingSeconds: 60,
  publishedAt: updatedAt - 1000,
  updatedAt,
  pinned: false,
});

describe('robots.txt', () => {
  it('⛔ THE RULE — it does not disallow everything', () => {
    const robots = buildRobots(ORIGIN);
    const disallow = (robots.rules as { disallow?: string | string[] }).disallow;

    expect(disallow === undefined || !String(disallow).split(',').includes('/')).toBe(true);

    // ⛔ THE CONTROL, and it is the whole point. An empty object contains no
    // `Disallow: /` either, and so does a function that threw and returned
    // nothing. Assert it says something POSITIVE in the same breath.
    expect(robots.sitemap).toBe(`${ORIGIN}/sitemap.xml`);
    expect((robots.rules as { allow?: string }).allow).toBe('/');
  });

  it('⚠️ the sitemap URL uses the real origin, not localhost', () => {
    // The trap robots.ts is force-dynamic for: BLOG_DOMAIN is unset at build
    // time, so a cached robots.txt would bake in localhost and serve it to
    // every crawler forever, with no error anywhere.
    expect(buildRobots(ORIGIN).sitemap).not.toContain('localhost');
    expect(buildRobots(ORIGIN).sitemap).toContain('blog.yoursite.example');
  });

  it('⛔ does not list /admin, which would publish the route names', () => {
    // Every admin route already 404s without a session. robots.txt is a public
    // document, not an access control - listing them tells every crawler where
    // to look. Same reasoning as requireAdmin answering 404 rather than 403.
    expect(JSON.stringify(buildRobots(ORIGIN))).not.toContain('admin');
  });
});

describe('the sitemap', () => {
  const posts = [item('newer', 1_770_000_000), item('older', 1_760_000_000)];

  it('lists the home page and every published post', () => {
    const urls = buildSitemap(posts, ORIGIN).map((e) => e.url);
    expect(urls).toContain(ORIGIN);
    expect(urls).toContain(`${ORIGIN}/posts/newer`);
    expect(urls).toContain(`${ORIGIN}/posts/older`);
    expect(urls).toHaveLength(3);
  });

  it('⚠️ lastmod is updatedAt, not publishedAt', () => {
    const entry = buildSitemap(posts, ORIGIN).find((e) => e.url.endsWith('/newer'))!;
    expect(entry.lastModified.getTime()).toBe(1_770_000_000 * 1000);
    // The control: the two differ in the fixture, so wiring lastmod to
    // publishedAt cannot pass by coincidence.
    expect(posts[0]!.publishedAt).not.toBe(posts[0]!.updatedAt);
  });

  it("the home page's lastmod is the newest post's", () => {
    const home = buildSitemap(posts, ORIGIN).find((e) => e.url === ORIGIN)!;
    expect(home.lastModified.getTime()).toBe(1_770_000_000 * 1000);
  });

  it('⛔ an empty corpus still produces a valid home entry', () => {
    // Not an empty sitemap: a site with no posts still has a home page, and an
    // empty <urlset> is the kind of thing that reads as "working".
    const entries = buildSitemap([], ORIGIN);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.url).toBe(ORIGIN);
    expect(entries[0]!.lastModified.getUTCFullYear()).toBeGreaterThan(2000);
  });

  it('⚠️ every URL is absolute', () => {
    for (const entry of buildSitemap(posts, ORIGIN)) {
      expect(entry.url.startsWith('https://')).toBe(true);
    }
  });
});

describe('the route files', () => {
  it('⛔ both are force-dynamic, or they are generated at build time', () => {
    // ⭐ Assert on the files, because this is the one property that cannot be
    // checked from the pure functions - and getting it wrong means a sitemap
    // frozen at image-build time, which is exactly what ADR-0001 forbids.
    for (const file of ['src/app/sitemap.ts', 'src/app/robots.ts']) {
      expect(readFileSync(file, 'utf8'), file).toContain(
        "export const dynamic = 'force-dynamic'",
      );
    }
  });
});
