import { SITE } from '@/site';
import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import type { IncomingMessage, RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import type { LookupFunction } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { Transform } from 'node:stream';
import { forbiddenReason } from './addresses';

/**
 * ⭐ #245, §2.4. A GET of a url I typed, that cannot be turned against the droplet.
 *
 * ⛔ THE CHECK IS IN THE LOOKUP. Node calls `lookup` to turn the host into the
 * address it is about to connect to; this one resolves, refuses if ANY address is
 * forbidden, and hands back exactly the addresses it checked. So the address checked
 * is the address connected to, with no window for DNS rebinding in between. An IP
 * literal never reaches `lookup`, so it is checked before the request is made.
 *
 * ⛔ And EVERY HOP. A redirect is a new url, checked from the top — scheme, port,
 * host — because a public url that answers `302 Location: http://127.0.0.1/` is the
 * classic way round a guard that only looked at the first one.
 *
 * ⚠️ `node:http(s)`, not `fetch`: #118 measured fetch behaving differently under
 * plain node and `next start`, and a security check has to mean the same thing in
 * both. These modules are the same in both.
 */

export const PAGE_LIMIT_BYTES = 512 * 1024;
export const IMAGE_LIMIT_BYTES = 4 * 1024 * 1024;
export const TIMEOUT_MS = 5000;
export const MAX_REDIRECTS = 3;
const USER_AGENT = `Theoria link preview (+https://${SITE.domain})`;

export class FetchRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FetchRefused';
  }
}

export type Resolved = { address: string; family: 4 | 6 };

export interface GuardedGetOptions {
  /** What happens past the limit: a page keeps its first bytes (the head is enough); an image is refused. */
  overLimit: 'truncate' | 'refuse';
  limitBytes: number;
  accept: string;
  timeoutMs?: number;
  /** ⚠️ Tests only. Resolution, so a "public" name can be made to resolve to anything. */
  resolve?: (host: string) => Promise<Resolved[]>;
  /** ⚠️ Tests only. AFTER the check, where to actually connect — a local listener. */
  pinTo?: (checked: Resolved) => Resolved;
  /** ⚠️ Tests only. The ports a url may name; production allows 80 and 443. */
  ports?: number[];
}

export interface GuardedResponse {
  url: string;
  status: number;
  contentType: string;
  body: Buffer;
  truncated: boolean;
}

const defaultResolve = async (host: string): Promise<Resolved[]> =>
  (await dnsLookup(host, { all: true, verbatim: true })) as Resolved[];

/** ⛔ Refuses with a reason, so a refused embed can say WHY it is a plain link. */
function checkUrl(raw: string, ports: number[]): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchRefused(`“${raw}” is not a url`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new FetchRefused(`${url.protocol} is not http or https`);
  if (url.username || url.password) throw new FetchRefused('a url with a password in it');
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
  if (!ports.includes(port)) throw new FetchRefused(`port ${port} is not allowed`);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    const why = forbiddenReason(host);
    if (why) throw new FetchRefused(`${host} is ${why}`);
  }
  return url;
}

function guardedLookup(options: GuardedGetOptions, onRefused: (error: FetchRefused) => void): LookupFunction {
  const resolve = options.resolve ?? defaultResolve;
  return ((hostname: string, lookupOptions: { all?: boolean }, callback: (...args: unknown[]) => void) => {
    resolve(hostname).then(
      (addresses) => {
        if (addresses.length === 0) return callback(new FetchRefused(`${hostname} resolves to nothing`));
        for (const { address } of addresses) {
          const why = forbiddenReason(address);
          if (why) {
            const refused = new FetchRefused(`${hostname} resolves to ${address}, which is ${why}`);
            onRefused(refused);
            return callback(refused);
          }
        }
        const dial = addresses.map((a) => (options.pinTo ? options.pinTo(a) : a));
        if (lookupOptions?.all) return callback(null, dial);
        return callback(null, dial[0]!.address, dial[0]!.family);
      },
      (error: Error) => callback(error),
    );
  }) as LookupFunction;
}

export async function guardedGet(start: string, options: GuardedGetOptions): Promise<GuardedResponse> {
  const ports = options.ports ?? [80, 443];
  const deadline = Date.now() + (options.timeoutMs ?? TIMEOUT_MS);
  let current = start;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = checkUrl(current, ports);
    const response = await requestOnce(url, options, deadline);
    if (response.redirect) {
      if (hop === MAX_REDIRECTS) throw new FetchRefused(`more than ${MAX_REDIRECTS} redirects`);
      current = new URL(response.redirect, url).toString();
      continue;
    }
    return { url: url.toString(), ...response.result! };
  }
  throw new FetchRefused(`more than ${MAX_REDIRECTS} redirects`);
}

interface Once {
  redirect?: string;
  result?: Omit<GuardedResponse, 'url'>;
}

function requestOnce(url: URL, options: GuardedGetOptions, deadline: number): Promise<Once> {
  return new Promise<Once>((resolvePromise, rejectPromise) => {
    let refusal: FetchRefused | null = null;
    let settled = false;
    const settle = (fn: () => void) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        fn();
      }
    };

    const requestOptions: RequestOptions = {
      method: 'GET',
      headers: { 'user-agent': USER_AGENT, accept: options.accept, 'accept-encoding': 'gzip, deflate, br' },
      lookup: guardedLookup(options, (refused) => (refusal = refused)),
      // ⚠️ One socket per request, closed after. Not a security rule — a pooled socket
      // would reuse an address already checked — but nothing lingers between publishes.
      agent: false,
    };
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = send(url, requestOptions, (res: IncomingMessage) => {
      const status = res.statusCode ?? 0;
      const location = res.headers.location;
      if (status >= 300 && status < 400 && location) {
        res.resume();
        return settle(() => resolvePromise({ redirect: location }));
      }
      if (status < 200 || status >= 300) {
        res.resume();
        return settle(() => rejectPromise(new FetchRefused(`${url.host} answered ${status}`)));
      }

      // ⛔ The limit is on what is DECODED, so a small gzip that inflates to gigabytes
      // stops at the limit rather than at the container's memory.
      const encoding = String(res.headers['content-encoding'] ?? 'identity').toLowerCase();
      let stream: NodeJS.ReadableStream = res;
      const decoders: Record<string, () => Transform> = { gzip: createGunzip, deflate: createInflate, br: createBrotliDecompress };
      if (encoding !== 'identity') {
        const make = decoders[encoding];
        if (!make) {
          res.resume();
          return settle(() => rejectPromise(new FetchRefused(`an unknown content-encoding: ${encoding}`)));
        }
        stream = res.pipe(make());
      }

      const chunks: Buffer[] = [];
      let size = 0;
      const finish = (truncated: boolean) =>
        settle(() =>
          resolvePromise({
            result: { status, contentType: String(res.headers['content-type'] ?? ''), body: Buffer.concat(chunks), truncated },
          }),
        );
      stream.on('data', (chunk: Buffer) => {
        if (settled) return;
        size += chunk.length;
        if (size > options.limitBytes) {
          if (options.overLimit === 'refuse') {
            settle(() => rejectPromise(new FetchRefused(`more than ${Math.round(options.limitBytes / 1024)} KB`)));
          } else {
            chunks.push(chunk.subarray(0, chunk.length - (size - options.limitBytes)));
            finish(true);
          }
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      stream.on('end', () => finish(false));
      stream.on('error', (error: Error) => settle(() => rejectPromise(error)));
    });

    const timer = setTimeout(() => {
      settle(() => rejectPromise(new FetchRefused(`no answer within ${options.timeoutMs ?? TIMEOUT_MS} ms`)));
      req.destroy();
    }, Math.max(0, deadline - Date.now()));

    req.on('error', (error: Error) => settle(() => rejectPromise(refusal ?? error)));
    req.end();
  });
}
