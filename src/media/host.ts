// ⚠️ Relative, because next.config.ts reaches this file and `@/` does not work there (csp.ts).
import { SITE } from '../site';

/**
 * Which host a blog image may be served from (#112).
 *
 * ⛔ In its own module because publish.ts needs it on the server and the editor
 * needs it in the browser, and neither may have its own idea. Two answers to
 * "is this URL ours" is one answer too many.
 */

/**
 * ⚠️ Read from the environment, not hard-coded. The bucket's public hostname is
 * in .env.prod; a constant here that disagreed with it would reject every image
 * actually uploaded — or, far worse, accept one from somewhere else.
 *
 * ⛔ Falls back to the production host rather than to "anything". A missing
 * variable must not become a permissive rule; it must become the strict one.
 */
export const DEFAULT_MEDIA_HOST = SITE.mediaHost;

export function mediaHost(env: Record<string, string | undefined> = process.env): string {
  return (env.MEDIA_R2_PUBLIC_HOST ?? '').trim() || DEFAULT_MEDIA_HOST;
}

/**
 * ⛔ Parsed as a URL, never matched as a string.
 *
 * `https://img.yoursite.example.evil.com/x.png` contains the host. So does
 * `https://evil.com/?x=img.yoursite.example`. Both are `startsWith`/`includes`
 * disasters, and both fail here because the parser is what decides what the
 * host is.
 */
export function isMediaUrl(value: string, env?: Record<string, string | undefined>): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  // ⛔ https only. An http image on an https page is a mixed-content block in
  // every browser, which reads as "the image is broken".
  if (url.protocol !== 'https:') return false;
  return url.hostname === mediaHost(env);
}
