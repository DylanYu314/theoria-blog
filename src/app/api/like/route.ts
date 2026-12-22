import { db } from '@/db/client';
import { likePost, likeState } from '@/analytics/likes';
import { assertSameOriginHeaders } from '@/lib/assertSameOrigin';
import { origin as expectedOrigin } from '@/auth/webauthn';
import { clientIp } from '@/lib/client-ip';
import { checkRateLimit, tooManyRequests } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const SLUG = /^[a-z0-9-]{1,200}$/;
export const MAX_LIKE_BYTES = 512;

/**
 * ⛔ no-store on EVERY answer. The post page around the button is edge-cached for an
 * hour; this is the one part of it that must not be, or a reader would see a count up to
 * an hour old and their own like would not appear.
 */
function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

/**
 * ⚠️ A draft and a slug that does not exist get the SAME answer. Anything else would let
 * a stranger ask whether a draft exists — which is what a draft's 404 is there to hide.
 */
const NOT_FOUND = () => json(404, { error: 'not found' });

/** ⭐ #290. The count, and whether this visitor has liked it. Fetched by the button. */
export async function GET(request: Request) {
  const limit = checkRateLimit('likeCounts', request.headers, '/api/like');
  if (!limit.allowed) return tooManyRequests(limit.retryAfter);

  const slug = new URL(request.url).searchParams.get('slug') ?? '';
  if (!SLUG.test(slug)) return json(400, { error: 'bad slug' });

  const state = likeState(
    db(),
    { slug, ip: clientIp(request.headers), userAgent: request.headers.get('user-agent') ?? '' },
    Math.floor(Date.now() / 1000),
  );
  return state ? json(200, state) : NOT_FOUND();
}

/**
 * ⭐ #290. Like a post. ⛔ §2.7: the explicit same-origin check at the top, as for every
 * mutating handler, and then likePost's own Sec-Fetch-Site rule — the first answers a
 * browser on another site, the second a script that is not a browser at all.
 */
export async function POST(request: Request) {
  try {
    assertSameOriginHeaders(request.headers, expectedOrigin());
  } catch (error) {
    return json(403, { error: 'cross-origin', reason: error instanceof Error ? error.message : 'refused' });
  }

  const limit = checkRateLimit('likes', request.headers, '/api/like');
  if (!limit.allowed) return tooManyRequests(limit.retryAfter);

  const text = await request.text();
  if (text.length > MAX_LIKE_BYTES) return json(413, { error: 'too big' });
  let body: { slug?: unknown };
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    return json(400, { error: 'not json' });
  }
  if (typeof body.slug !== 'string' || !SLUG.test(body.slug)) return json(400, { error: 'bad slug' });

  const outcome = likePost(
    db(),
    {
      slug: body.slug,
      ip: clientIp(request.headers),
      userAgent: request.headers.get('user-agent') ?? '',
      fetchSite: request.headers.get('sec-fetch-site'),
    },
    Math.floor(Date.now() / 1000),
  );
  if (outcome.ok) return json(200, { count: outcome.count, liked: outcome.liked });
  if (outcome.reason === 'not-same-origin') return json(403, { error: 'cross-origin', reason: 'Sec-Fetch-Site is not same-origin' });
  return NOT_FOUND();
}
