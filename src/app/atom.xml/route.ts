import { feedResponse } from '@/seo/feed-response';

/** ⛔ Same reason as the sitemap: a cached feed is a feed frozen at build time. */
export const dynamic = 'force-dynamic';

export const GET = () => feedResponse('atom', 'en');
