import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FetchRefused, guardedGet, MAX_REDIRECTS, PAGE_LIMIT_BYTES } from '../src/embeds/guarded-get';
import type { GuardedGetOptions, Resolved } from '../src/embeds/guarded-get';

/**
 * ⛔ #245. The SSRF guard, against a real server on 127.0.0.1 — which the guard
 * refuses, so every test that wants to reach it goes through a name the STUB
 * resolver says is public, and `pinTo` sends the checked connection to the listener.
 * ⚠️ So: a control that the stub bites, ahead of everything that relies on it.
 *
 * ⛔ "Refused" is asserted TWO ways: the call rejects, AND the listener saw nothing.
 * A guard that rejects after the request has already gone out has guarded nothing.
 */

const PUBLIC = '93.184.216.34';
const seen: string[] = [];
let port = 0;

const server = createServer((req, res) => {
  seen.push(req.url!);
  const path = req.url!;
  if (path === '/page') return res.end('<html><head><title>Hello</title></head></html>');
  if (path.startsWith('/hop/')) {
    const left = Number(path.split('/')[2]);
    res.statusCode = 302;
    res.setHeader('location', left > 0 ? `/hop/${left - 1}` : '/page');
    return res.end();
  }
  if (path === '/to-loopback') {
    res.statusCode = 302;
    res.setHeader('location', `http://127.0.0.1:${port}/page`);
    return res.end();
  }
  if (path === '/to-private-name') {
    res.statusCode = 302;
    res.setHeader('location', `http://private.test:${port}/page`);
    return res.end();
  }
  if (path === '/big') return res.end(Buffer.alloc(600 * 1024, 'a'));
  if (path === '/bomb') {
    res.setHeader('content-encoding', 'gzip');
    return res.end(gzipSync(Buffer.alloc(20 * 1024 * 1024)));
  }
  if (path === '/slow') return void setTimeout(() => res.end('late'), 3000);
  res.statusCode = 404;
  res.end();
});

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
  seen.length = 0;
});

const NAMES: Record<string, Resolved[]> = {
  'public.test': [{ address: PUBLIC, family: 4 }],
  'loopback.test': [{ address: '127.0.0.1', family: 4 }],
  'private.test': [{ address: '10.0.0.5', family: 4 }],
  // ⛔ one good address and one bad: ANY forbidden address refuses the name
  'mixed.test': [
    { address: PUBLIC, family: 4 },
    { address: '169.254.169.254', family: 4 },
  ],
};
const resolve = vi.fn(async (host: string) => NAMES[host] ?? []);

const options = (over: Partial<GuardedGetOptions> = {}): GuardedGetOptions => ({
  overLimit: 'truncate',
  limitBytes: PAGE_LIMIT_BYTES,
  accept: 'text/html',
  resolve,
  pinTo: (checked) => (checked.address === PUBLIC ? { address: '127.0.0.1', family: 4 } : checked),
  ports: [port],
  ...over,
});

const at = (host: string, path: string) => `http://${host}:${port}${path}`;

async function refused(url: string, why: RegExp, over: Partial<GuardedGetOptions> = {}) {
  await expect(guardedGet(url, options(over))).rejects.toThrow(why);
}

describe('the stubs bite', () => {
  it('the resolver stub is what the guard asks, and a public name reaches the listener', async () => {
    resolve.mockClear();
    const got = await guardedGet(at('public.test', '/page'), options());
    expect(resolve).toHaveBeenCalledWith('public.test');
    expect(got.body.toString()).toContain('<title>Hello</title>');
    expect(seen).toEqual(['/page']);
  });
});

describe('refused, and the request never went out', () => {
  it('a name that resolves to loopback — refused at connect', async () => {
    await refused(at('loopback.test', '/page'), /127\.0\.0\.1, which is loopback/);
    expect(seen).toEqual([]);
  });

  it('a name with one forbidden address among good ones', async () => {
    await refused(at('mixed.test', '/page'), /169\.254\.169\.254/);
    expect(seen).toEqual([]);
  });

  it.each([
    [`http://127.0.0.1:PORT/page`, /loopback/],
    [`http://[::1]:PORT/page`, /loopback/],
    [`http://169.254.169.254:PORT/latest/meta-data/`, /metadata/],
    [`http://10.0.0.1:PORT/`, /private/],
    [`http://100.64.0.1:PORT/`, /carrier-grade/],
    // ⚠️ The URL parser turns these into 127.0.0.1 — checked as an address, not as text
    [`http://2130706433:PORT/`, /loopback/],
    [`http://0x7f.1:PORT/`, /loopback/],
    [`http://[::ffff:127.0.0.1]:PORT/`, /loopback/],
  ])('the literal %s', async (url, why) => {
    await refused(url.replace('PORT', String(port)), why);
    expect(seen).toEqual([]);
  });

  it('a redirect to loopback — refused at the hop, after only the first request', async () => {
    await refused(at('public.test', '/to-loopback'), /loopback/);
    expect(seen).toEqual(['/to-loopback']);
  });

  it('a redirect to a name that resolves privately — the whole check again', async () => {
    await refused(at('public.test', '/to-private-name'), /10\.0\.0\.5/);
    expect(seen).toEqual(['/to-private-name']);
  });

  it.each([
    ['ftp://public.test/x', /not http or https/],
    ['file:///etc/passwd', /not http or https/],
    ['http://user:pass@public.test/', /password/],
    ['not a url', /not a url/],
  ])('%s', async (url, why) => {
    await refused(url, why);
  });

  it('a port that is not allowed', async () => {
    await refused('http://public.test:22/', /port 22/);
  });

  /** ⛔ The real defaults: 80 and 443 only, whatever a url names. */
  it('without the test seam, 8080 is refused', async () => {
    await expect(guardedGet('http://public.test:8080/', { overLimit: 'truncate', limitBytes: 1, accept: '*/*', resolve })).rejects.toThrow(/port 8080/);
  });
});

describe('the limits', () => {
  it(`${MAX_REDIRECTS} redirects are followed`, async () => {
    const got = await guardedGet(at('public.test', `/hop/${MAX_REDIRECTS - 1}`), options());
    expect(got.body.toString()).toContain('Hello');
  });

  it('one more is refused', async () => {
    await refused(at('public.test', `/hop/${MAX_REDIRECTS}`), /more than 3 redirects/);
  });

  it('a 600 KB page keeps its first 512 KB, and says it was cut', async () => {
    const got = await guardedGet(at('public.test', '/big'), options());
    expect(got.body.byteLength).toBe(PAGE_LIMIT_BYTES);
    expect(got.truncated).toBe(true);
  });

  it('an image over its limit is refused, not cut — half an image is no image', async () => {
    await refused(at('public.test', '/big'), /more than 512 KB/, { overLimit: 'refuse' });
  });

  /** ⛔ 20 MB of gzip-inflated zeros stops at the limit, not at the container's memory. */
  it('a compression bomb stops at the limit of what it DECODES to', async () => {
    const got = await guardedGet(at('public.test', '/bomb'), options());
    expect(got.body.byteLength).toBe(PAGE_LIMIT_BYTES);
  });

  it('a slow server times out', async () => {
    await refused(at('public.test', '/slow'), /no answer within 500 ms/, { timeoutMs: 500 });
  });
});

it('FetchRefused is what a refusal is, so a caller can tell it from a bug', async () => {
  await expect(guardedGet('ftp://x/', options())).rejects.toBeInstanceOf(FetchRefused);
});
