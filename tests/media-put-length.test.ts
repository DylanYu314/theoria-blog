import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { putObject } from '../src/media/r2';
import type { MediaConfig } from '../src/media/r2';

/**
 * ⭐ Issue #199. Writing a variant back to R2 answered **411 Length Required**,
 * so every image insert failed at the third step — after the CORS rule was in
 * and the browser's PUT to R2 had finally started working.
 *
 * ⛔ THE REQUEST WENT OUT `transfer-encoding: chunked`, WITH NO LENGTH. Measured
 * inside the production build, not reasoned about: I ran the real `putObject`
 * against a local server from a route in `next start` and read the headers off
 * the wire. `content-length: null, transfer-encoding: chunked`. R2 refuses that.
 *
 * ⚠️ AND IT DOES NOT HAPPEN UNDER PLAIN NODE. The same call outside Next sends a
 * content-length quite happily — my first probe did exactly that and told me the
 * hypothesis was wrong. Something in the server runtime reconstructs the request
 * with a STREAM body, and a stream has no length to compute.
 *
 * ⛔ So the test stubs fetch with a wrapper that does the same thing. Without
 * that, this file would pass with the fix removed — which is the whole reason it
 * exists. The stub is justified by the measurement above, and by the two probes
 * below it: a stream body with no explicit length goes out chunked; the same
 * body with one does not.
 */

const PORT = 4603;

interface Seen {
  method: string;
  url: string;
  contentLength: string | undefined;
  transferEncoding: string | undefined;
  bytes: number;
}

let server: Server;
let seen: Seen[];

const config: MediaConfig = {
  accountId: 'account',
  accessKeyId: 'AKIAEXAMPLE',
  secretAccessKey: 'secret',
  bucket: 'blog-media',
  publicHost: 'img.yoursite.example',
  endpointOverride: `http://127.0.0.1:${PORT}`,
};

/**
 * ⚠️ Stands in for whatever the server runtime does to `fetch`. It reconstructs
 * the request and passes the body on as a stream — the shape that loses the
 * length, reproduced here so the assertion can fail.
 */
function streamingFetch(original: typeof fetch): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input as string, init);
    return original(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      // @ts-expect-error `duplex` is required by node for a stream body.
      duplex: 'half',
    });
  }) as typeof fetch;
}

beforeEach(async () => {
  seen = [];
  server = createServer((request, response) => {
    let bytes = 0;
    request.on('data', (chunk: Buffer) => {
      bytes += chunk.byteLength;
    });
    request.on('end', () => {
      seen.push({
        method: request.method ?? '',
        url: request.url ?? '',
        contentLength: request.headers['content-length'],
        transferEncoding: request.headers['transfer-encoding'],
        bytes,
      });
      response.writeHead(200).end('ok');
    });
  });
  await new Promise<void>((resolve) => server.listen(PORT, '127.0.0.1', () => resolve()));
  vi.stubGlobal('fetch', streamingFetch(globalThis.fetch));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('writing a variant back to R2', () => {
  it('⛔ sends a content-length, because R2 answers 411 to a request without one', async () => {
    await putObject(config, 'posts/2026/09/x-400.webp', Buffer.alloc(2048, 7), 'image/webp');

    // ⛔ The control FIRST: the request actually arrived. Every assertion below
    // is trivially true of a request that was never made.
    expect(seen, 'nothing reached the server').toHaveLength(1);
    const request = seen[0]!;
    expect(request.method).toBe('PUT');
    expect(request.url).toBe('/blog-media/posts/2026/09/x-400.webp');
    expect(request.bytes).toBe(2048);

    expect(request.contentLength).toBe('2048');
    // ⚠️ And NOT chunked. This is the half R2 objects to: a body with no length
    // it can check before accepting.
    expect(request.transferEncoding).toBeUndefined();
  });

  it('⛔ the stub really can lose a length — the control for the control', async () => {
    // Without an explicit header, the same wrapper produces exactly what
    // production produced. If this ever stops being true, the test above has
    // stopped being able to fail and is worth nothing.
    await fetch(`http://127.0.0.1:${PORT}/raw`, {
      method: 'PUT',
      body: new Uint8Array(2048),
      headers: { 'content-type': 'image/webp' },
    });

    expect(seen).toHaveLength(1);
    expect(seen[0]!.contentLength).toBeUndefined();
    expect(seen[0]!.transferEncoding).toBe('chunked');
  });

  it('reports the status when the write is refused, with the key in the message', async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    server = createServer((_request, response) => response.writeHead(411).end());
    await new Promise<void>((resolve) => server.listen(PORT, '127.0.0.1', () => resolve()));

    await expect(
      putObject(config, 'posts/2026/09/x-400.webp', Buffer.alloc(16), 'image/webp'),
    ).rejects.toThrow(/could not write posts\/2026\/09\/x-400\.webp to blog-media: 411/);
  });
});
