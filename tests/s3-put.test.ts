import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AwsClient } from 'aws4fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// ⭐ jsdom comes with it, and with jsdom the undici that is half of this problem.
import 'isomorphic-dompurify';
import { putBytes } from '../src/lib/s3-put';

/** ⭐ #381. A PUT to R2 has to work inside a page AND inside a scheduled job. See s3-put.ts. */

let server: Server;
let url: string;
let seen: { length: string | undefined; chunked: string | undefined; body: string; signed: boolean }[];
let answers: number[];
beforeEach(async () => {
  seen = [];
  answers = [];
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      seen.push({ length: request.headers['content-length'], chunked: request.headers['transfer-encoding'], body, signed: /^AWS4-HMAC-SHA256 /.test(request.headers.authorization ?? '') });
      response.writeHead(answers.shift() ?? 200).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/bucket/key`;
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await new Promise((resolve) => server.close(resolve));
});

const aws = new AwsClient({ accessKeyId: 'k', secretAccessKey: 's', region: 'auto', service: 's3' });
const bytes = () => new TextEncoder().encode('hello');

/** What Next does to fetch inside a page: the body goes on as a stream (#199). */
function wrapLikeNext() {
  const native = globalThis.fetch;
  vi.stubGlobal('fetch', (input: RequestInfo, init?: RequestInit) => {
    const request = new Request(input, init);
    return native(request.url, { method: request.method, headers: request.headers, body: request.body, duplex: 'half' } as RequestInit);
  });
}

describe.each([['in a scheduled job', () => undefined], ['inside a page', wrapLikeNext]])('%s', (_where, arrange) => {
  it('arrives whole, signed, and with its length', async () => {
    arrange();
    expect((await putBytes(aws, url, bytes(), { 'content-type': 'text/plain' })).status).toBe(200);
    expect(seen).toEqual([{ length: '5', chunked: undefined, body: 'hello', signed: true }]);
  });
});

/** ⭐ The controls: each simpler way fails in one of the two places, or this file proves nothing. */
describe('why it is not simpler', () => {
  it('bytes with their length are refused in a job, before anything is sent', async () => {
    const plain = fetch(url, { method: 'PUT', body: bytes(), headers: { 'content-length': '5' } });
    await expect(plain).rejects.toMatchObject({ cause: { message: 'invalid content-length header' } });
    expect(seen).toEqual([]);
  });

  it('bytes without it go out with no length inside a page, which R2 answers with 411', async () => {
    wrapLikeNext();
    await fetch(url, { method: 'PUT', body: bytes() });
    expect(seen[0]).toMatchObject({ length: undefined, chunked: 'chunked' });
  });
});

it('tries again when R2 has a bad moment, with the whole body each time', async () => {
  answers = [503, 500, 200];
  expect((await putBytes(aws, url, bytes(), {})).status).toBe(200);
  expect(seen.map((request) => request.body)).toEqual(['hello', 'hello', 'hello']);
});

it('⛔ gives up after three, and does not repeat a refusal', async () => {
  answers = [500, 500, 500, 200];
  expect((await putBytes(aws, url, bytes(), {})).status).toBe(500);
  expect(seen).toHaveLength(3);
  answers = [403];
  expect((await putBytes(aws, url, bytes(), {})).status).toBe(403);
  expect(seen).toHaveLength(4);
});
