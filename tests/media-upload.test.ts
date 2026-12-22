import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mediaConfig } from '../src/media/r2';
import {
  MAX_UPLOAD_BYTES,
  PRESIGN_TTL_SECONDS,
  UPLOAD_TYPES,
  UploadRejected,
  expiryOf,
  presignUpload,
  uploadKey,
} from '../src/media/upload';

/**
 * ⭐ Issue #110. The browser uploads straight to R2, so a 10 MB image never
 * passes through a 384 MB container that also has to be a polite neighbour to
 * MiO. That makes the signature the security boundary: whatever it permits has
 * already been permitted.
 */

const CONFIG = mediaConfig({
  R2_ACCOUNT_ID: 'acct123',
  MEDIA_R2_ACCESS_KEY_ID: 'key',
  MEDIA_R2_SECRET_ACCESS_KEY: 'secret',
  MEDIA_R2_BUCKET: 'blog-media',
  MEDIA_R2_PUBLIC_HOST: 'img.yoursite.example',
});

const AT = new Date('2026-09-18T17:00:00Z');

describe('the key is derived, never taken', () => {
  /**
   * ⛔ A client filename is a path traversal AND an overwrite of someone else's
   * object, in one field. These are the strings that would do it.
   */
  it.each([
    '../../live/blog.db',
    '/etc/passwd',
    '..%2f..%2fblog.db',
    'perfectly-normal.png',
  ])('a filename like %s cannot influence the key', async (filename) => {
    const presigned = await presignUpload({
      config: CONFIG,
      contentType: 'image/png',
      contentLength: 100,
      now: AT,
      // ⚠️ There is no filename parameter to pass. That is the point: this
      // asserts the shape of the API, not a sanitiser I would have to trust.
    });
    expect(presigned.key).not.toContain(filename);
    expect(presigned.key).not.toContain('..');
    expect(presigned.key).toMatch(/^posts\/2026\/09\/[0-9A-HJKMNP-TV-Z]{26}\.png$/);
  });

  /** ⛔ The extension comes from the CONTENT TYPE, so `.php` has no way in. */
  it.each(Object.entries(UPLOAD_TYPES))('%s produces a .%s key', (type, extension) => {
    expect(uploadKey(type, AT).endsWith(`.${extension}`)).toBe(true);
  });

  it('refuses a type that is not on the list', () => {
    expect(() => uploadKey('image/svg+xml', AT)).toThrow(UploadRejected);
    expect(() => uploadKey('application/x-php', AT)).toThrow(UploadRejected);
  });

  it('two uploads in the same second do not collide', async () => {
    const keys = new Set<string>();
    for (let i = 0; i < 25; i += 1) keys.add(uploadKey('image/png', AT));
    expect(keys.size).toBe(25);
  });
});

describe('the constraints are in the signature', () => {
  /**
   * ⛔ THE ONE THAT MATTERS. If content-type and content-length are not signed,
   * the browser can send anything of any size and R2 will take it — and this
   * whole design exists so the bytes are never checked after arriving.
   */
  it('signs content-type and content-length', async () => {
    const presigned = await presignUpload({
      config: CONFIG,
      contentType: 'image/png',
      contentLength: 1234,
      now: AT,
    });
    const signedHeaders = new URL(presigned.url).searchParams.get('X-Amz-SignedHeaders') ?? '';
    expect(signedHeaders.split(';')).toEqual(
      expect.arrayContaining(['content-length', 'content-type', 'host']),
    );
  });

  it('and hands back exactly the headers the browser must send', async () => {
    const presigned = await presignUpload({
      config: CONFIG,
      contentType: 'image/webp',
      contentLength: 4096,
      now: AT,
    });
    expect(presigned.headers).toEqual({ 'content-type': 'image/webp', 'content-length': '4096' });
  });

  /**
   * ⛔ aws4fetch defaults X-Amz-Expires to 86400 for s3 when the url does not
   * already carry one. Forget to set it and every mint is a write url valid for
   * a DAY. This asserts the number is ours.
   */
  it('expires in minutes, not in the library default of a day', async () => {
    const presigned = await presignUpload({
      config: CONFIG,
      contentType: 'image/png',
      contentLength: 100,
      now: AT,
    });
    const expires = new URL(presigned.url).searchParams.get('X-Amz-Expires');
    expect(expires).toBe(String(PRESIGN_TTL_SECONDS));
    expect(Number(expires)).toBeLessThanOrEqual(900);
    expect(expires).not.toBe('86400');
  });

  it.each(['image/svg+xml', 'text/html', 'application/pdf', ''])(
    'refuses to sign %s',
    async (contentType) => {
      await expect(
        presignUpload({ config: CONFIG, contentType, contentLength: 100, now: AT }),
      ).rejects.toThrow(UploadRejected);
    },
  );

  it.each([0, -1, 1.5, NaN, MAX_UPLOAD_BYTES + 1])('refuses a size of %s', async (contentLength) => {
    await expect(
      presignUpload({ config: CONFIG, contentType: 'image/png', contentLength, now: AT }),
    ).rejects.toThrow(UploadRejected);
  });

  /** ⚠️ The boundary itself must be allowed, or the cap is off by one. */
  it('allows exactly the maximum', async () => {
    const presigned = await presignUpload({
      config: CONFIG,
      contentType: 'image/png',
      contentLength: MAX_UPLOAD_BYTES,
      now: AT,
    });
    expect(presigned.headers['content-length']).toBe(String(MAX_UPLOAD_BYTES));
  });
});

describe('expiry', () => {
  /**
   * ⛔ THE CONTROL THE ISSUE WARNS ABOUT. "If the test clock does not actually
   * move, 'it expired' and 'the test did nothing' are the same green."
   *
   * So both directions are asserted in ONE test, from the same run: a url signed
   * now expires in the future, a url signed an hour ago expires in the past. If
   * the clock never moved, these two would agree and the test fails.
   */
  it('a fresh url is in the future and an old one is in the past', async () => {
    const fresh = await presignUpload({
      config: CONFIG,
      contentType: 'image/png',
      contentLength: 100,
      now: AT,
      signedAt: AT,
    });
    const stale = await presignUpload({
      config: CONFIG,
      contentType: 'image/png',
      contentLength: 100,
      now: AT,
      signedAt: new Date(AT.getTime() - 60 * 60 * 1000),
    });

    const freshExpiry = expiryOf(fresh.url);
    const staleExpiry = expiryOf(stale.url);
    expect(freshExpiry, 'could not read the expiry back out of the url').not.toBeNull();
    expect(staleExpiry).not.toBeNull();

    expect(freshExpiry!.getTime()).toBeGreaterThan(AT.getTime());
    expect(staleExpiry!.getTime()).toBeLessThan(AT.getTime());
    // ⚠️ And they must differ, or both readings came from the same clock.
    expect(freshExpiry!.getTime()).not.toBe(staleExpiry!.getTime());
  });

  /**
   * ⚠️ Read back OUT of the url, not compared to what I passed in. Asserting
   * against my own input would be comparing a constant to itself.
   */
  it('the expiry is derived from the url, not from the caller', async () => {
    const presigned = await presignUpload({
      config: CONFIG,
      contentType: 'image/png',
      contentLength: 100,
      now: AT,
      signedAt: AT,
    });
    expect(expiryOf(presigned.url)!.toISOString()).toBe(
      new Date(AT.getTime() + PRESIGN_TTL_SECONDS * 1000).toISOString(),
    );
  });

  it('⛔ the control - expiryOf returns null when there is nothing to read', () => {
    expect(expiryOf('https://example.com/no-signature')).toBeNull();
  });
});

describe('what the caller gets back', () => {
  it('points the PUT at the S3 endpoint and the public url at the CDN host', async () => {
    const presigned = await presignUpload({
      config: CONFIG,
      contentType: 'image/png',
      contentLength: 100,
      now: AT,
    });
    expect(presigned.url).toContain('acct123.r2.cloudflarestorage.com');
    expect(presigned.url).toContain('/blog-media/');
    // ⛔ Different hosts, deliberately. Signing is for one; readers use the other.
    expect(presigned.publicUrl).toBe(`https://img.yoursite.example/${presigned.key}`);
    expect(presigned.publicUrl).not.toContain('r2.cloudflarestorage.com');
  });

  /** ⚠️ The secret must never be in something handed to a browser. */
  it('never leaks the secret key', async () => {
    const presigned = await presignUpload({
      config: CONFIG,
      contentType: 'image/png',
      contentLength: 100,
      now: AT,
    });
    const everything = JSON.stringify(presigned);
    expect(everything).not.toContain('secret');
    // ⭐ The control: the access key ID IS expected in a presigned url, so a
    // blanket "no credentials anywhere" test would be wrong as well as green.
    expect(presigned.url).toContain('key%2F');
  });
});

/**
 * ⛔ A MECHANISM WITH NO WAY IN IS NOT A FEATURE.
 *
 * Everything above asserts what is IN the url. Whether R2 *enforces* it is a
 * different question, and the issue is explicit that a bad type or an oversized
 * body must be "rejected by R2, not merely by the client". That needs a real
 * request, from where the credential is — the droplet, which has no repo.
 */
describe('the enforcement check reaches the droplet', () => {
  const dockerfile = readFileSync('Dockerfile', 'utf8');
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
    scripts: Record<string, string>;
  };

  it('is bundled and copied into the image', () => {
    expect(pkg.scripts['build:presign-check']).toContain('src/media/cli-presign-check.ts');
    expect(dockerfile).toContain('build:presign-check');
    expect(dockerfile).toContain('presign-check.cjs');
  });

  /** ⛔ The control: a string search that matches nothing looks like one that matches. */
  it('and the search can miss', () => {
    expect(dockerfile).not.toContain('presign-check-that-does-not-exist.cjs');
  });
});
