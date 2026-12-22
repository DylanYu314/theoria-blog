// ⛔ From upload-limits, NEVER from upload: that module imports aws4fetch,
// and this file runs in the browser. See upload-limits.ts.
import { UPLOAD_TYPES } from '@/media/upload-limits';

/**
 * The browser's half of the upload (#110, #111, #112).
 *
 * ⛔ THREE STEPS, AND THE BYTES NEVER TOUCH THE CONTAINER.
 *
 *   1. ask the admin route to mint a presigned PUT
 *   2. PUT the file STRAIGHT TO R2 with exactly the headers it signed
 *   3. ask the admin route to make the variants and the blurhash
 *
 * §2.4 and Part 1: a 10 MB image must not pass through a 384 MB container that
 * also has to be a polite neighbour to MiO. Step 2 is the whole reason this is
 * three requests instead of one.
 */

export interface UploadedImage {
  src: string;
  width: number;
  height: number;
  blurhash: string;
}

export type UploadStep = 'sign' | 'put' | 'process';

export class UploadFailed extends Error {
  constructor(
    readonly step: UploadStep,
    message: string,
  ) {
    super(message);
    this.name = 'UploadFailed';
  }
}

/** ⚠️ Named so the message can say which image, when several are dropped at once. */
async function errorText(response: Response, fallback: string): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? `${fallback} (${response.status})`;
}

/**
 * ⛔ #194. A request that never completes THROWS — it does not come back with a
 * status.
 *
 * `fetch` rejects with a TypeError when the network is down, when the origin is
 * unreachable, and — the case that cost me an evening — when a CORS preflight is
 * refused. None of those are `!response.ok`, so all of them skipped every status
 * check below and arrived as "something went wrong", the one message with no
 * information in it.
 *
 * ⚠️ The R2 wording is a guess about a cause, and it says so. A guess that names
 * the most likely cause is worth more than silence, as long as it cannot be read
 * as a diagnosis.
 */
async function send(step: UploadStep, url: string, init: RequestInit): Promise<Response> {
  /**
   * ⛔ #330. The guess above was wrong for a month: the admin's OWN policy refused the
   * PUT, which rejects exactly as a refused preflight does. But that one the browser
   * announces, with a `securitypolicyviolation` event — so it is listened for, and said.
   */
  const blocked: string[] = [];
  const onViolation = (event: SecurityPolicyViolationEvent) => {
    if (event.blockedURI.startsWith(new URL(url, location.href).origin)) blocked.push(event.violatedDirective);
  };
  if (typeof document !== 'undefined') document.addEventListener('securitypolicyviolation', onViolation);
  try {
    return await fetch(url, init);
  } catch (caught) {
    const why = caught instanceof Error ? caught.message : 'the request did not complete';
    // ⚠️ The event is a task of its own: measured in Chromium and Firefox arriving AFTER
    // the rejection, and before a zero-delay timeout. Without this wait it is missed.
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (blocked.length > 0) {
      throw new UploadFailed(step, `this page's Content-Security-Policy blocked the request (${blocked[0]}) — the code needs fixing, not the bucket`);
    }
    throw new UploadFailed(
      step,
      step === 'put'
        ? `could not reach the storage service (${why}) — a refused preflight looks exactly like this, and means the bucket has no CORS rule for this site`
        : `could not reach the server (${why})`,
    );
  } finally {
    if (typeof document !== 'undefined') document.removeEventListener('securitypolicyviolation', onViolation);
  }
}

/**
 * ⭐ #180. The bridge that lets a DROP say something.
 *
 * ⛔ The toolbar owns the message area, and a drop happens nowhere near React —
 * the same problem the maths panel has, solved the same way (math-events.ts).
 *
 * ⛔ AND THE WORDING LIVES HERE, next to the class it reads, so the two paths
 * cannot drift. The toolbar formatted the step inline before this; a second copy
 * is a second thing to forget.
 */
export const IMAGE_UPLOAD_ERROR_EVENT = 'theoria:image-upload-error';

export interface ImageUploadErrorDetail {
  message: string;
}

/**
 * ⚠️ NAMED BY STEP, and by file. "Upload failed" tells me nothing; "the storage
 * service refused the upload" and "could not prepare the image" send me to
 * completely different places, and the second means the original is already in
 * the bucket. The file name matters because several can be dropped at once.
 */
export function uploadErrorMessage(caught: unknown, file: File): string {
  const named = file.name || 'that image';
  return caught instanceof UploadFailed
    ? `${named}: ${caught.message} (at the ${caught.step} step)`
    : `${named}: something went wrong uploading that image.`;
}

export function dispatchUploadError(caught: unknown, file: File): void {
  if (typeof document === 'undefined') return;
  document.dispatchEvent(
    new CustomEvent<ImageUploadErrorDetail>(IMAGE_UPLOAD_ERROR_EVENT, {
      detail: { message: uploadErrorMessage(caught, file) },
    }),
  );
}

export function isUploadableImage(file: File): boolean {
  return Object.keys(UPLOAD_TYPES).includes(file.type);
}

export async function uploadImage(file: File): Promise<UploadedImage> {
  if (!isUploadableImage(file)) {
    throw new UploadFailed(
      'sign',
      `${file.type || 'that file'} is not an image type I can publish`,
    );
  }

  const signed = await send('sign', '/api/admin/media', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ contentType: file.type, contentLength: file.size }),
  });
  if (!signed.ok) throw new UploadFailed('sign', await errorText(signed, 'could not start the upload'));

  /**
   * ⭐ `publicUrl` comes back from the SAME response that mints the signature.
   *
   * ⚠️ I first rebuilt it here from the key plus a hostname held in a module
   * variable. That is a second source of truth for the media host and a piece of
   * mutable state to initialise — both avoidable, because the server already
   * knows the answer and says so.
   */
  const { url, headers, key, publicUrl } = (await signed.json()) as {
    url: string;
    headers: Record<string, string>;
    key: string;
    publicUrl: string;
  };

  /**
   * ⛔ EXACTLY the headers the signature covers. content-type and content-length
   * are both signed, so a different value is a different signature and R2
   * refuses it — which is the point, not an inconvenience.
   *
   * ⚠️ `content-length` is a forbidden header name for fetch to set, and that is
   * fine: the browser sets it from the body, and the signature only needs the
   * value to match.
   */
  const put = await send('put', url, { method: 'PUT', body: file, headers });
  if (!put.ok) {
    throw new UploadFailed('put', `the storage service refused the upload (${put.status})`);
  }

  const processed = await send('process', '/api/admin/media/process', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key }),
  });
  if (!processed.ok) {
    /**
     * ⚠️ The original IS uploaded at this point. §2.4's expected failures are an
     * image already smaller than the smallest variant, and a format sharp cannot
     * read — both must be loud HERE rather than leave a post pointing at
     * variants that were never written.
     */
    throw new UploadFailed('process', await errorText(processed, 'could not prepare the image'));
  }

  const result = (await processed.json()) as {
    width: number;
    height: number;
    blurhash: string;
  };

  /**
   * ⛔ The PUBLIC url, never the signed one. The signed url carries a signature
   * and expires in five minutes; putting it in a post would publish a link that
   * is broken before anyone reads it.
   */
  return {
    src: publicUrl,
    width: result.width,
    height: result.height,
    blurhash: result.blurhash,
  };
}
