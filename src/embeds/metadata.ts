import { parse } from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];

/**
 * ⭐ #245. What a fetched page says about itself: Open Graph first, then Twitter,
 * then the plain `<title>` and description.
 *
 * ⛔ Everything here is TEXT a stranger wrote. It is returned as text and escaped
 * where it is rendered (render/publish.ts); nothing from the page is ever treated
 * as markup, and the provider's own embed `html` is never read at all.
 */

export const MAX_TITLE = 200;
export const MAX_DESCRIPTION = 300;
export const MAX_SITE_NAME = 80;

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']);

/**
 * The video id of a YouTube url, or null. ⚠️ By parsing the url, not by searching it:
 * `https://evil.example/?u=youtube.com/watch?v=…` is not a YouTube link.
 */
export function youtubeId(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  let id: string | null = null;
  if (host === 'youtu.be') id = url.pathname.split('/')[1] ?? null;
  else if (YOUTUBE_HOSTS.has(host)) {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'watch') id = url.searchParams.get('v');
    else if (['shorts', 'embed', 'live', 'v'].includes(parts[0] ?? '')) id = parts[1] ?? null;
  }
  return id && VIDEO_ID.test(id) ? id : null;
}

export interface PageMeta {
  title: string | null;
  description: string | null;
  siteName: string | null;
  /** Absolute, http(s), or null. */
  image: string | null;
}

const clean = (value: string | undefined, max: number): string | null => {
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return [...text].length > max ? `${[...text].slice(0, max - 1).join('')}…` : text;
};

function attr(element: Element, name: string): string | undefined {
  return element.attrs.find((a) => a.name === name)?.value;
}

function textOf(node: Node): string {
  if (node.nodeName === '#text') return (node as DefaultTreeAdapterMap['textNode']).value;
  return 'childNodes' in node ? node.childNodes.map(textOf).join('') : '';
}

export function pageMeta(html: string, pageUrl: string): PageMeta {
  const meta = new Map<string, string>();
  let title: string | undefined;

  const walk = (node: Node): void => {
    if ('tagName' in node) {
      if (node.tagName === 'meta') {
        const key = (attr(node, 'property') ?? attr(node, 'name') ?? '').toLowerCase();
        const content = attr(node, 'content');
        // ⚠️ The FIRST of each wins: a page that repeats og:title further down is
        // usually a widget, not the page.
        if (key && content !== undefined && !meta.has(key)) meta.set(key, content);
      }
      if (node.tagName === 'title' && title === undefined) title = textOf(node);
      // ⛔ Not inside these: a <template> or an inline SVG's <title> is not the page's.
      if (node.tagName === 'template' || node.tagName === 'svg') return;
    }
    if ('childNodes' in node) node.childNodes.forEach(walk);
  };
  walk(parse(html) as unknown as Node);

  const pick = (...keys: string[]) => keys.map((k) => meta.get(k)).find((v) => v !== undefined && v.trim() !== '');

  let image: string | null = null;
  const rawImage = pick('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src');
  if (rawImage) {
    try {
      const resolved = new URL(rawImage.trim(), pageUrl);
      if (resolved.protocol === 'https:' || resolved.protocol === 'http:') image = resolved.toString();
    } catch {
      image = null;
    }
  }

  return {
    title: clean(pick('og:title', 'twitter:title') ?? title, MAX_TITLE),
    description: clean(pick('og:description', 'twitter:description', 'description'), MAX_DESCRIPTION),
    siteName: clean(pick('og:site_name', 'application-name'), MAX_SITE_NAME),
    image,
  };
}
