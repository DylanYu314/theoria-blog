/**
 * What the upload route will accept, with no dependency on the signer (#112).
 *
 * ⛔ THIS FILE EXISTS FOR THE SAME REASON image-widths.ts DOES, one file later.
 * The browser's upload flow needs to know which types are allowed, and
 * importing that from `upload.ts` dragged **aws4fetch** — the SigV4 signer,
 * which holds the code that touches the secret key — into the browser bundle.
 *
 * ⚠️ Caught by the bundle-boundary test written an hour earlier, in seconds
 * rather than in CI. That is the entire argument for having written it.
 */

/**
 * ⛔ The allowlist, and also the extension table. The key's extension comes from
 * the CONTENT TYPE, never from the client's filename — so there is exactly one
 * place a new format can be admitted, and no way to smuggle `.php` past it.
 */
export const UPLOAD_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
};

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
