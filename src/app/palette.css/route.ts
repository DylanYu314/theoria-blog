import { db } from '@/db/client';
import { paletteStylesheet } from '@/db/queries/palette';

/**
 * ⭐ #149, ADR-0003. The generated half of the stylesheet — every colour and
 * size any post has ever used, as one rule each.
 *
 * ⛔ A ROUTE, not a file written to disk. Publishing must never require a
 * rebuild or a redeploy, and the container's filesystem is not durable: the
 * image is recreated whenever auto-deploy finds a new one, and Litestream
 * replicates the database, not the container. The rows survive; a written file
 * would not.
 *
 * ⚠️ `force-dynamic` for the same reason the feeds have it — a palette frozen at
 * build time is a palette that cannot gain the colour I used this morning.
 */
export const dynamic = 'force-dynamic';

export function GET() {
  const { css } = paletteStylesheet(db());
  return new Response(css, {
    headers: {
      'content-type': 'text/css; charset=utf-8',
      /**
       * ⛔ IMMUTABLE, and safe only because the url carries a hash of these
       * exact bytes. post.css is versioned by GIT_SHA, which works because its
       * content changes only when the image does; this file changes when I
       * publish, so a build version here would leave readers holding last
       * week's palette for a year with the new colour rendering as nothing.
       */
      'cache-control': 'public, max-age=31536000, immutable',
    },
  });
}
