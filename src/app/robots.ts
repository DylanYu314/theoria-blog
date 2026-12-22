import type { MetadataRoute } from 'next';
import { buildRobots } from '@/seo/sitemap';
import { origin as siteOrigin } from '@/auth/webauthn';

/**
 * ⛔ force-dynamic even though this reads no database.
 *
 * ⚠️ The reason is subtler than the sitemap's: the `Sitemap:` line contains the
 * ORIGIN, and the origin comes from BLOG_DOMAIN. At build time BLOG_DOMAIN is
 * not set - CI builds with no environment at all - so a cached robots.txt would
 * bake in `http://localhost:3000/sitemap.xml` and serve that to every crawler,
 * forever, with no error anywhere.
 */
export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  return buildRobots(siteOrigin());
}
