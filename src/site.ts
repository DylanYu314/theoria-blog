/**
 * ⭐ #383. Whose site this is. Running a copy of this blog starts here, and nothing else
 * in `src/` says a name or an address.
 *
 * ⚠️ `BLOG_DOMAIN` and `MEDIA_R2_PUBLIC_HOST`, set where the site runs, still win at run
 * time. They have to agree with this file, and `tests/site.test.ts` checks mine do.
 *
 * ⛔ Changing `domain` on a site already in use stops its passkeys working: a passkey
 * belongs to the exact address that made it.
 */
export const SITE = {
  /** ⭐ Part 5: spelt the same everywhere, here and off the site, or a search engine sees two people. */
  author: 'Your Name',
  name: "Your Name's Blog",
  domain: 'blog.yoursite.example',
  /** Where pictures are served from. */
  mediaHost: 'img.yoursite.example',
} as const;

/** The name as it is set on a page: with a real apostrophe. Titles and feeds keep the plain one. */
export const SITE_NAME_SET = SITE.name.replaceAll("'", '’');
