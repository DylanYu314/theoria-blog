import { createServer } from 'node:http';
import type { IncomingHttpHeaders, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { processUpload } from '../src/media/process';
import type { MediaConfig } from '../src/media/r2';
import { presignUpload } from '../src/media/upload';

/**
 * ⭐ #309. A small R2: it keeps each object's metadata the way S3 does, so these tests
 * read what a GET would answer afterwards and not which headers a function was handed.
 *
 * ⚠️ It is still not R2. The real proof is a GET on img.yoursite.example after a live upload.
 */
const YEAR = 'public, max-age=31536000, immutable';
const KEY = 'posts/2026/12/01M2WWABCDEFGHJKMNPQRSTVWX.png';

interface Stored {
  body: Buffer;
  type: string | undefined;
  cache: string | undefined;
}

let server: Server;
let config: MediaConfig;
let objects: Map<string, Stored>;
let copyAnswer: { status: number; body: string };

function put(path: string, headers: IncomingHttpHeaders, body: Buffer): { status: number; body: string } {
  const source = headers['x-amz-copy-source'];
  if (typeof source !== 'string') {
    objects.set(path, { body, type: headers['content-type'], cache: headers['cache-control'] });
    return { status: 200, body: '' };
  }
  const from = objects.get(source);
  if (!from) return { status: 404, body: '<Error><Code>NoSuchKey</Code></Error>' };
  if (copyAnswer.body.includes('<CopyObjectResult')) {
    // ⛔ COPY (the default) keeps the old metadata and ignores the new. REPLACE is the only
    // directive that changes anything, and it drops whatever is not sent again.
    const replace = headers['x-amz-metadata-directive'] === 'REPLACE';
    objects.set(path, replace ? { body: from.body, type: headers['content-type'], cache: headers['cache-control'] } : from);
  }
  return copyAnswer;
}

beforeEach(async () => {
  objects = new Map();
  copyAnswer = { status: 200, body: '<CopyObjectResult><ETag>"x"</ETag></CopyObjectResult>' };
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const path = request.url ?? '';
      if (request.method === 'PUT') {
        const answer = put(path, request.headers, Buffer.concat(chunks));
        response.writeHead(answer.status).end(answer.body);
        return;
      }
      const found = objects.get(path);
      response.writeHead(found ? 200 : 404).end(found?.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  config = {
    accountId: 'account',
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'secret',
    bucket: 'blog-media',
    publicHost: 'img.yoursite.example',
    endpointOverride: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  };
  const body = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#336699' } }).png().toBuffer();
  // What the browser leaves behind: a type, and no cache header.
  objects.set(`/blog-media/${KEY}`, { body, type: 'image/png', cache: undefined });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('⭐ #309: what is stored after an upload', () => {
  it('⛔ the original and every variant are stored with a year, immutable', async () => {
    const before = objects.get(`/blog-media/${KEY}`)!.body;
    const result = await processUpload(config, KEY);

    expect(result.cacheNote).toBeNull();
    expect(result.variants.length).toBeGreaterThan(0);
    expect(objects.size).toBe(result.variants.length + 1);
    for (const [path, stored] of objects) expect(stored.cache, path).toBe(YEAR);

    // ⛔ REPLACE drops the type if it is not sent again, and a picture with no type downloads.
    const original = objects.get(`/blog-media/${KEY}`)!;
    expect(original.type).toBe('image/png');
    expect(original.body.equals(before)).toBe(true);
  });

  it.each([
    ['a refusal', { status: 403, body: '<Error><Code>AccessDenied</Code></Error>' }],
    // ⛔ S3 may answer 200 and still have failed; only the body says so.
    ['a 200 with an error inside', { status: 200, body: '<Error><Code>InternalError</Code></Error>' }],
  ])('%s leaves the upload working, and says why', async (_what, answer) => {
    copyAnswer = answer;
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const result = await processUpload(config, KEY);

    expect(result.width).toBe(900);
    expect(result.variants.length).toBeGreaterThan(0);
    expect(result.cacheNote).toMatch(/could not set cache-control on posts\/.*(AccessDenied|InternalError)/);
    expect(log).toHaveBeenCalledOnce();
  });
});

/**
 * ⛔ The bucket's CORS rule allows `content-type` and nothing else. A cache header on the
 * browser's PUT looks like the obvious way to do this, and would fail every upload.
 */
it('⛔ the browser is never told to send a header the bucket would refuse', async () => {
  const presigned = await presignUpload({ config, contentType: 'image/png', contentLength: 10 });
  expect(Object.keys(presigned.headers).sort()).toEqual(['content-length', 'content-type']);
});
