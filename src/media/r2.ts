import { AwsClient } from 'aws4fetch';
import { putBytes } from '@/lib/s3-put';

/**
 * The media bucket's S3 client. Issue #109.
 *
 * ⛔ A SECOND bucket and a SECOND token, never Litestream's. §2.4 is explicit,
 * and the reason is blunt: Litestream's credential is the only thing standing
 * between me and losing the database. A media token that could also write there
 * would put every image upload one bug away from the backups.
 *
 * ⚠️ So the variable names are deliberately NOT the `R2_*` ones. Two credentials
 * that differ only by which half of a config block they sit in are two
 * credentials I will eventually mix up.
 */

export interface MediaConfig {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** The public hostname objects are served from — `img.yoursite.example`. */
  publicHost: string;
  /**
   * ⚠️ Tests only, and `mediaConfig()` never sets it. It exists so a check can
   * point the REAL read and write functions at a local server and look at the
   * bytes that go out — which is how #199 was found, after two guesses about
   * transfer encoding that were both wrong.
   */
  endpointOverride?: string;
}

/** ⚠️ The account id is shared with Litestream: it is a fact about the account,
 *  not about a token, and a second copy is a second thing to drift. */
export const MEDIA_ENV = [
  'R2_ACCOUNT_ID',
  'MEDIA_R2_ACCESS_KEY_ID',
  'MEDIA_R2_SECRET_ACCESS_KEY',
  'MEDIA_R2_BUCKET',
  'MEDIA_R2_PUBLIC_HOST',
] as const;

export class MediaNotConfigured extends Error {
  constructor(readonly missing: string[]) {
    super(`media storage is not configured: ${missing.join(', ')} unset`);
    this.name = 'MediaNotConfigured';
  }
}

/**
 * ⛔ Throws rather than returning a half-built config. A client with an empty
 * secret produces a 403 from R2, which reads as "the token is wrong" and sends
 * me to Cloudflare to debug a credential that is simply absent.
 */
/**
 * ⚠️ `Record<string, string | undefined>`, not `NodeJS.ProcessEnv`. This reads
 * five named variables and needs nothing else, and the narrower type forces a
 * test to hand it a whole environment it does not use.
 */
export function mediaConfig(env: Record<string, string | undefined> = process.env): MediaConfig {
  const missing = MEDIA_ENV.filter((name) => !(env[name] ?? '').trim());
  if (missing.length > 0) throw new MediaNotConfigured(missing);

  return {
    accountId: env.R2_ACCOUNT_ID!.trim(),
    accessKeyId: env.MEDIA_R2_ACCESS_KEY_ID!.trim(),
    secretAccessKey: env.MEDIA_R2_SECRET_ACCESS_KEY!.trim(),
    bucket: env.MEDIA_R2_BUCKET!.trim(),
    publicHost: env.MEDIA_R2_PUBLIC_HOST!.trim(),
  };
}

/** `https://<account>.r2.cloudflarestorage.com` — the S3 API, not the public host. */
export function endpoint(config: MediaConfig): string {
  return config.endpointOverride ?? `https://${config.accountId}.r2.cloudflarestorage.com`;
}

/** Where a reader fetches an object. ⚠️ Not the S3 endpoint: that one needs a signature. */
export function publicUrl(config: MediaConfig, key: string): string {
  return `https://${config.publicHost}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

export function client(config: MediaConfig): AwsClient {
  return new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    // ⚠️ R2 ignores the region but SigV4 does not: the signature covers it, so
    // it has to match what R2 expects, which is `auto`.
    region: 'auto',
    service: 's3',
  });
}

export interface ProbeResult {
  what: string;
  status: number;
  ok: boolean;
}

/** One signed request, reported rather than thrown — both outcomes are data here. */
async function probe(
  aws: AwsClient,
  what: string,
  url: string,
  init?: RequestInit,
): Promise<ProbeResult> {
  const response = await aws.fetch(url, init);
  // ⚠️ Drain the body. An undrained response keeps the socket open and the CLI
  // hangs after printing its verdict, which looks like the probe failing.
  await response.arrayBuffer().catch(() => undefined);
  return { what, status: response.status, ok: response.ok };
}

/**
 * ⭐ THE SCOPE CHECK. A token is only scoped if it REFUSES the thing it should.
 *
 * ⛔ The denial probe is a LIST, never a write. If the token turns out to be
 * over-scoped, a PUT would have proved the point by putting a stray object in
 * the backup bucket. A list tells me the same thing and touches nothing.
 */
export async function checkScope(
  config: MediaConfig,
  backupBucket: string,
  now = Date.now(),
): Promise<{ allowed: ProbeResult[]; denied: ProbeResult; pass: boolean }> {
  const aws = client(config);
  const base = endpoint(config);
  const key = `.scope-check/${now}.txt`;

  const allowed: ProbeResult[] = [];
  allowed.push(
    await probe(aws, `PUT ${config.bucket}/${key}`, `${base}/${config.bucket}/${key}`, {
      method: 'PUT',
      body: 'scope check',
    }),
  );
  allowed.push(
    await probe(aws, `GET ${config.bucket}/${key}`, `${base}/${config.bucket}/${key}`),
  );
  allowed.push(
    await probe(aws, `DELETE ${config.bucket}/${key}`, `${base}/${config.bucket}/${key}`, {
      method: 'DELETE',
    }),
  );

  const denied = await probe(
    aws,
    `LIST ${backupBucket} (must be refused)`,
    `${base}/${backupBucket}?list-type=2&max-keys=1`,
  );

  return { allowed, denied, pass: scopeVerdict(allowed, denied) };
}

/**
 * ⛔ BOTH halves, and this is the whole idea in one line.
 *
 * A token that can do everything and a correctly scoped one are
 * indistinguishable if you only check that media writes work — which is the
 * half nobody doubts. The verdict is pure and separately tested for exactly
 * that reason: it is the sentence the check exists to say.
 */
export function scopeVerdict(allowed: readonly ProbeResult[], denied: ProbeResult): boolean {
  // ⚠️ An empty `allowed` must NOT pass. `[].every(...)` is true, so without
  // this a run that made no probes at all would report a correctly scoped
  // token — the emptiest possible false positive.
  if (allowed.length === 0) return false;
  return allowed.every((probe) => probe.ok) && !denied.ok;
}

/** Fetches one object's bytes. ⚠️ Buffered: the caller is about to decode it anyway. */
export async function getObject(config: MediaConfig, key: string): Promise<Buffer> {
  const aws = client(config);
  const response = await aws.fetch(`${endpoint(config)}/${config.bucket}/${key}`);
  if (!response.ok) {
    throw new Error(`could not read ${key} from ${config.bucket}: ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/**
 * ⭐ #309. A year, and `immutable`: every key names its bytes. Uploads and variants carry
 * a ULID, cards and embed thumbnails a content hash, so a url never means anything else.
 *
 * ⚠️ The cost, accepted: a deleted image can stay in a browser's cache for up to a year.
 */
export const MEDIA_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/**
 * ⭐ #309. Puts the cache header on an original the BROWSER uploaded.
 *
 * ⛔ Not sent by the browser itself, which looks simpler: the bucket's CORS rule allows
 * `content-type` and nothing else, so one more header fails the preflight and every
 * upload with it. This copies the object onto itself inside R2 — the bytes never pass
 * through the container — and needs no dashboard change.
 *
 * ⛔ REPLACE drops ALL the old metadata, so the content type has to be sent again.
 */
export async function setImmutable(config: MediaConfig, key: string, contentType: string): Promise<void> {
  const aws = client(config);
  const response = await aws.fetch(`${endpoint(config)}/${config.bucket}/${key}`, {
    method: 'PUT',
    headers: {
      'x-amz-copy-source': `/${config.bucket}/${key}`,
      'x-amz-metadata-directive': 'REPLACE',
      'content-type': contentType,
      'cache-control': MEDIA_CACHE_CONTROL,
    },
  });
  const body = await response.text().catch(() => '');
  // ⛔ S3's copy can answer 200 with an <Error> in the body, so the status alone is not
  // the result. The result is a <CopyObjectResult>.
  if (!response.ok || !body.includes('<CopyObjectResult')) {
    throw new Error(`could not set cache-control on ${key}: ${response.status} ${body.slice(0, 200)}`.trim());
  }
}

/** Writes one object. Used for variants, which are produced server-side. */
export async function putObject(
  config: MediaConfig,
  key: string,
  body: Buffer,
  contentType: string,
): Promise<void> {
  const aws = client(config);
  const response = await putBytes(aws, `${endpoint(config)}/${config.bucket}/${key}`, body, {
    'content-type': contentType,
    'cache-control': MEDIA_CACHE_CONTROL,
  });
  await response.arrayBuffer().catch(() => undefined);
  if (!response.ok) {
    throw new Error(`could not write ${key} to ${config.bucket}: ${response.status}`);
  }
}
