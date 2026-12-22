import { AwsV4Signer } from 'aws4fetch';
import { ulid } from 'ulid';
import type { MediaConfig } from './r2';
import { MAX_UPLOAD_BYTES, UPLOAD_TYPES } from './upload-limits';
import { endpoint, publicUrl } from './r2';

/**
 * Presigned PUT, so a 10 MB image never passes through the container (#110).
 *
 * ⛔ A MEMORY-BUDGET DECISION, not a convenience one. §2.4 and Part 1: the
 * blog's ceiling is 384 MB and it exists so MiO is never disturbed. An upload
 * route that proxied the bytes would put the whole file in the process that also
 * has to be a polite neighbour.
 */

/**
 * ⭐ Re-exported so existing callers are unchanged — the DECLARATIONS live in
 * upload-limits.ts, which imports nothing. Anything the browser loads must
 * import from there: importing from this file drags aws4fetch, and with it the
 * signing code, into the bundle.
 */
export { MAX_UPLOAD_BYTES, UPLOAD_TYPES } from './upload-limits';

/**
 * ⛔ Five minutes, and it MUST be set explicitly.
 *
 * aws4fetch defaults `X-Amz-Expires` to **86400** for s3 when the url does not
 * already carry one. Forget this and every mint is a write URL valid for a day.
 * A presigned URL that never meaningfully expires is a public write endpoint
 * with extra steps.
 */
export const PRESIGN_TTL_SECONDS = 300;

export class UploadRejected extends Error {
  constructor(readonly reason: 'type' | 'size', message: string) {
    super(message);
    this.name = 'UploadRejected';
  }
}

/**
 * ⛔ The key is derived HERE, server side. Never the client's filename.
 *
 * A client-supplied name is a path traversal and an overwrite of someone else's
 * object in one parameter: `../../live/blog.db` is a filename. A ULID is unique,
 * sorts by time, and carries nothing the client chose.
 *
 * ⚠️ The date prefix is for me, not for the machine - it makes the bucket
 * listable by eye when I am wondering what is in it.
 */
export function uploadKey(contentType: string, now = new Date()): string {
  const extension = UPLOAD_TYPES[contentType];
  if (!extension) throw new UploadRejected('type', `${contentType} is not an allowed image type`);

  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `posts/${year}/${month}/${ulid(now.getTime())}.${extension}`;
}

export interface PresignedUpload {
  /** The URL the browser PUTs to. Carries the signature in its query string. */
  url: string;
  /** ⛔ Exactly these headers, or the signature does not match and R2 refuses. */
  headers: Record<string, string>;
  key: string;
  /** Where the object will be readable once uploaded. */
  publicUrl: string;
  expiresAt: string;
  maxBytes: number;
}

export interface PresignInput {
  config: MediaConfig;
  contentType: string;
  contentLength: number;
  now?: Date;
  /** ⚠️ Tests only: signing in the past is how an already-expired URL is made. */
  signedAt?: Date;
}

/** `20260918T170000Z`, which is the only date format SigV4 accepts. */
function amzDate(date: Date): string {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

/**
 * ⭐ THE CONSTRAINTS LIVE IN THE SIGNATURE, not in a check afterwards.
 *
 * `content-type` and `content-length` are passed as headers AND `allHeaders` is
 * set, so both end up in `X-Amz-SignedHeaders`. The browser must then send
 * exactly this type and exactly this many bytes, or R2 rejects the request
 * before a byte of body is stored.
 *
 * ⛔ `allHeaders` IS LOAD-BEARING AND LOOKS OPTIONAL. aws4fetch keeps an
 * `UNSIGNABLE_HEADERS` set that contains `content-type` and `content-length`
 * by name, so without it `X-Amz-SignedHeaders` is just `host` — a signature
 * that constrains nothing but the bucket and the key.
 *
 * ⚠️ I wrote the opposite here first, having read `signableHeaders = ['host',
 * ...headers.keys()]` and stopped one line before the `.filter()`. The test
 * asserting the signed-header list is what caught it; nothing about the minted
 * url looks different.
 *
 * ⛔ Checking afterwards would be checking after the 10 MB has already arrived
 * somewhere, which is the thing this whole design exists to prevent.
 */
export async function presignUpload(input: PresignInput): Promise<PresignedUpload> {
  const { config, contentType, contentLength } = input;
  const now = input.now ?? new Date();

  if (!UPLOAD_TYPES[contentType]) {
    throw new UploadRejected('type', `${contentType} is not an allowed image type`);
  }
  if (!Number.isInteger(contentLength) || contentLength <= 0) {
    throw new UploadRejected('size', 'the upload size must be a positive whole number of bytes');
  }
  if (contentLength > MAX_UPLOAD_BYTES) {
    throw new UploadRejected(
      'size',
      `${contentLength} bytes is over the ${MAX_UPLOAD_BYTES} byte limit`,
    );
  }

  const key = uploadKey(contentType, now);
  const signedAt = input.signedAt ?? now;

  // ⛔ X-Amz-Expires is set on the url BEFORE signing. See PRESIGN_TTL_SECONDS.
  const target = new URL(`${endpoint(config)}/${config.bucket}/${key}`);
  target.searchParams.set('X-Amz-Expires', String(PRESIGN_TTL_SECONDS));

  const headers = {
    'content-type': contentType,
    'content-length': String(contentLength),
  };

  const signer = new AwsV4Signer({
    method: 'PUT',
    url: target.toString(),
    headers,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: 's3',
    region: 'auto',
    signQuery: true,
    datetime: amzDate(signedAt),
    // ⛔ See above. Without this the two constraints are not in the signature.
    allHeaders: true,
  });

  const signed = await signer.sign();

  return {
    url: signed.url.toString(),
    headers,
    key,
    publicUrl: publicUrl(config, key),
    expiresAt: new Date(signedAt.getTime() + PRESIGN_TTL_SECONDS * 1000).toISOString(),
    maxBytes: MAX_UPLOAD_BYTES,
  };
}

/**
 * When a presigned url stops being valid, read back OUT of the url itself.
 *
 * ⚠️ Derived from `X-Amz-Date` + `X-Amz-Expires`, not from what I believe I
 * passed in. The issue warns that the expiry control is the one most likely to
 * pass for the wrong reason, and asserting against my own input would be exactly
 * that: comparing a constant to itself.
 */
export function expiryOf(presignedUrl: string): Date | null {
  const params = new URL(presignedUrl).searchParams;
  const date = params.get('X-Amz-Date');
  const expires = Number(params.get('X-Amz-Expires'));
  if (!date || !Number.isFinite(expires)) return null;

  const iso = date.replace(
    /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/,
    '$1-$2-$3T$4:$5:$6Z',
  );
  const signed = new Date(iso);
  if (Number.isNaN(signed.getTime())) return null;
  return new Date(signed.getTime() + expires * 1000);
}
