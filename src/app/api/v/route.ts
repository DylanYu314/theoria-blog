import { db } from '@/db/client';
import { recordView } from '@/analytics/record';
import { clientIp } from '@/lib/client-ip';
import { checkRateLimit, tooManyRequests } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/** A slug and a referrer are all a beacon sends; anything bigger is not one. */
export const MAX_BEACON_BYTES = 2048;

const NOTHING = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });

/**
 * ⭐ #289, §2.8. The view beacon: `navigator.sendBeacon('/api/v')` from a post that has
 * been visible for 3 seconds.
 *
 * ⚠️ 204 whether or not anything was recorded. Answering "no such post" differently
 * would make this a way for a stranger to ask whether a slug exists — the thing a
 * draft's 404 exists to hide.
 *
 * ⛔ The address goes into the hash in recordView and nowhere else.
 */
export async function POST(request: Request) {
  const limit = checkRateLimit('views', request.headers, '/api/v');
  if (!limit.allowed) return tooManyRequests(limit.retryAfter);

  const text = await request.text();
  if (text.length > MAX_BEACON_BYTES) return new Response(null, { status: 413 });

  let body: { slug?: unknown; referrer?: unknown };
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    return new Response(null, { status: 400 });
  }
  if (typeof body.slug !== 'string' || !/^[a-z0-9-]{1,200}$/.test(body.slug)) return new Response(null, { status: 400 });

  try {
    recordView(
      db(),
      {
        slug: body.slug,
        referrer: typeof body.referrer === 'string' ? body.referrer.slice(0, 2048) : null,
        ip: clientIp(request.headers),
        userAgent: request.headers.get('user-agent') ?? '',
        country: request.headers.get('cf-ipcountry'),
        fetchSite: request.headers.get('sec-fetch-site'),
      },
      Math.floor(Date.now() / 1000),
    );
  } catch (error) {
    // ⚠️ A reader's page never sees this; I do, in the log.
    console.error('[views] could not record:', error instanceof Error ? error.message : error);
  }
  return NOTHING();
}
