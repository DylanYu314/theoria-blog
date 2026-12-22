import { NextResponse } from 'next/server';
import { NotAuthorisedError, requireAdmin } from '@/auth/requireAdmin';
import { assertSameOrigin, refusedOrigin } from '@/lib/assertSameOrigin';
import { origin as expectedOrigin } from '@/auth/webauthn';
import { MediaNotConfigured, mediaConfig } from '@/media/r2';
import { MAX_UPLOAD_BYTES, UPLOAD_TYPES, UploadRejected, presignUpload } from '@/media/upload';
import { unexpectedMediaFailure } from '@/media/route-errors';

export const dynamic = 'force-dynamic';

/**
 * Mints one presigned PUT. Issue #110.
 *
 * ⛔ requireAdmin() is called HERE, in this file. Guard 2's static half asserts
 * that every module under src/app/api/admin does its own check, and its dynamic
 * half probes this route twice - with no cookie, and with a well-formed but
 * invalid one, because src/proxy.ts 404s on cookie SHAPE alone and its own
 * comment says that is an optimisation rather than the control.
 *
 * ⚠️ What this route does NOT do is touch the bytes. It returns a url and the
 * exact headers the browser must send; the browser then talks to R2 directly.
 * A 10 MB image never enters this process - see §2.4 and the 384 MB ceiling.
 */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request, expectedOrigin());
  } catch (error) {
    return NextResponse.json({ error: refusedOrigin(error) }, { status: 400 });
  }

  try {
    await requireAdmin();
  } catch (error) {
    // 404, not 401 - no reason to confirm the route exists to someone probing.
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
  const contentType = typeof body?.contentType === 'string' ? body.contentType : '';
  const contentLength = typeof body?.contentLength === 'number' ? body.contentLength : NaN;

  /**
   * ⚠️ The client's FILENAME is deliberately not a parameter. It is not
   * sanitised here, it is not accepted here: the key is derived server-side from
   * the content type and a ULID. A filename is a path traversal and an overwrite
   * of someone else's object in one field.
   */
  try {
    const presigned = await presignUpload({
      config: mediaConfig(),
      contentType,
      contentLength,
    });
    return NextResponse.json(presigned);
  } catch (error) {
    if (error instanceof UploadRejected) {
      return NextResponse.json(
        {
          error: error.message,
          reason: error.reason,
          allowed: Object.keys(UPLOAD_TYPES),
          maxBytes: MAX_UPLOAD_BYTES,
        },
        { status: 400 },
      );
    }
    if (error instanceof MediaNotConfigured) {
      // ⛔ 503, not 500: the code is fine and the deployment is not, and those
      // send me to completely different places.
      return NextResponse.json({ error: 'media storage is not configured' }, { status: 503 });
    }
    // ⛔ #197, and the same reasoning as the process route: an empty 500 is a
    // failure that knew what went wrong and threw the answer away.
    return unexpectedMediaFailure('minting the upload url', error);
  }
}
