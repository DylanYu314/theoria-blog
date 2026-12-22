import { NextResponse } from 'next/server';
import { NotAuthorisedError, requireAdmin } from '@/auth/requireAdmin';
import { assertSameOrigin, refusedOrigin } from '@/lib/assertSameOrigin';
import { origin as expectedOrigin } from '@/auth/webauthn';
import { MediaNotConfigured, mediaConfig } from '@/media/r2';
import { processUpload } from '@/media/process';
import { VariantsRejected } from '@/media/variants';
import { unexpectedMediaFailure } from '@/media/route-errors';

export const dynamic = 'force-dynamic';

/**
 * Makes the variants for an object that has already been uploaded (#111).
 *
 * ⛔ requireAdmin() is called HERE. Guard 2's static half asserts every module
 * under src/app/api/admin does its own check, and its dynamic half probes this
 * route with no cookie and with a well-formed invalid one.
 *
 * ⚠️ The key comes from the client, and that is safe ONLY because it is matched
 * against the shape this service mints (#110) rather than used as given. A key
 * from anywhere else is refused, so this cannot be turned into "read me any
 * object in the bucket".
 */
const MINTED_KEY = /^posts\/\d{4}\/\d{2}\/[0-9A-HJKMNP-TV-Z]{26}\.(png|jpg|webp|avif|gif)$/;

export async function POST(request: Request) {
  try {
    assertSameOrigin(request, expectedOrigin());
  } catch (error) {
    return NextResponse.json({ error: refusedOrigin(error) }, { status: 400 });
  }

  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof NotAuthorisedError) {
      return NextResponse.json({ error: 'not found' }, { status: 404 });
    }
    /**
     * ⚠️ #197 deliberately does NOT reach this one. Everything below here has
     * passed requireAdmin; this throw happens DURING it, so the caller may be
     * anybody — and an auth subsystem's error message is the last thing to hand
     * to someone who has not authenticated.
     */
    throw error;
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const key = typeof body?.key === 'string' ? body.key : '';

  if (!MINTED_KEY.test(key)) {
    // ⛔ Not "sanitised" — refused. The only keys this accepts are ones #110
    // could have produced, which is a much smaller claim to have to defend.
    return NextResponse.json({ error: 'that is not a key this service minted' }, { status: 400 });
  }

  try {
    return NextResponse.json(await processUpload(mediaConfig(), key));
  } catch (error) {
    if (error instanceof VariantsRejected) {
      /**
       * ⚠️ 422, and the reason by name. §2.4's expected failures are an image
       * that is already small and a format sharp cannot read — both must fail
       * LOUDLY here rather than leave a post pointing at variants that were
       * never written. A missing variant should be visible at publish, never to
       * a reader.
       */
      return NextResponse.json({ error: error.message, reason: error.reason }, { status: 422 });
    }
    if (error instanceof MediaNotConfigured) {
      return NextResponse.json({ error: 'media storage is not configured' }, { status: 503 });
    }
    // ⛔ #197. Everything else USED TO RETHROW, which Next answers with an empty
    // 500 - a status code and nothing else, for a failure that knew exactly what
    // had gone wrong. See route-errors.ts.
    return unexpectedMediaFailure('preparing the image', error);
  }
}
