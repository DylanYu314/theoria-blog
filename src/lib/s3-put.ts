import type { AwsClient } from 'aws4fetch';

/**
 * ⭐ #381. One PUT of some bytes to R2, for the pictures and the backups.
 *
 * ⛔ A STREAM with its length written by hand, because that is the only shape that works
 * everywhere this runs. Measured, with a local server reading the headers:
 *
 *                                 inside a page or route    in a scheduled job
 *                                 (Next has wrapped fetch)  (it may not have yet)
 *   bytes, no length              chunked → R2 says 411     fine
 *   bytes, length by hand         fine                      "invalid content-length header"
 *   a stream, length by hand      fine                      fine
 *
 * ⚠️ The refusal in the last column needs jsdom loaded as well — the sanitiser's — which
 * swaps in its own `undici`. So it would come and go with what had run before it.
 */
const ATTEMPTS = 3;

export async function putBytes(aws: AwsClient, url: string, body: Uint8Array, headers: Record<string, string>, signal?: AbortSignal): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    // A stream can be read once, so each attempt makes its own.
    const init = {
      method: 'PUT',
      body: new Blob([new Uint8Array(body)]).stream(),
      duplex: 'half',
      headers: { ...headers, 'content-length': String(body.byteLength) },
      signal,
    } as RequestInit;
    const response = await fetch(await aws.sign(url, init));
    if (response.status < 500 || attempt === ATTEMPTS) return response;
    await response.arrayBuffer().catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
  }
}
