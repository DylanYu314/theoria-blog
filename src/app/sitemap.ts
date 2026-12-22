import type { MetadataRoute } from 'next';
import { db } from '@/db/client';
import { listPublishedPosts } from '@/db/queries/posts';
import { buildSitemap } from '@/seo/sitemap';
import { origin as siteOrigin } from '@/auth/webauthn';

/**
 * ⛔ force-dynamic, and it is not a performance choice.
 *
 * Next's own docs: "sitemap.js is a special Route Handler that is **cached by
 * default** unless it uses a Request-time API or dynamic config option." Cached
 * means generated at BUILD time - which would read the database during
 * `next build`, and ADR-0001's whole guarantee is that publishing a post never
 * needs a rebuild. A build-time sitemap would list the posts that existed when
 * the image was built and never mention another one.
 *
 * ⭐ CI already proves this for free: `next build` runs with DATABASE_URL
 * deliberately UNSET, so a sitemap that read the database at build time would
 * crash there. Same control that keeps every page dynamic.
 */
export const dynamic = 'force-dynamic';

export default function sitemap(): MetadataRoute.Sitemap {
  return buildSitemap(listPublishedPosts(db()), siteOrigin(), listPublishedPosts(db(), 'zh'));
}
