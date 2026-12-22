/**
 * ⭐ #385. Who the tests think the site belongs to, whatever `src/site.ts` says.
 *
 * The tests write addresses out in full, so with the real file somebody who made this site
 * their own got 36 red tests for it. `vitest.config.mts` puts this one in its place.
 * ⚠️ `tests/site.test.ts` reads the real one.
 */
export const SITE = {
  author: 'Your Name',
  name: "Your Name's Blog",
  domain: 'blog.yoursite.example',
  mediaHost: 'img.yoursite.example',
} as const;

export const SITE_NAME_SET = 'Your Name’s Blog';
