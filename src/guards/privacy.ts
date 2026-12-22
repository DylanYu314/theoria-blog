import { parse } from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';

/**
 * ⭐ GUARD 3 — privacy-policy (#241). Part 3 of the plan: over the rendered
 * html, **every host a reader's browser is asked to contact** must be one the
 * policy allows and names.
 *
 * ⛔ "ASKED TO CONTACT" MEANS WITHOUT A CLICK. An `<a href>` to cloudflare.com
 * is somewhere a reader may choose to go; an `<img src>` there is a request
 * their browser makes on their behalf the moment the page loads. Only the
 * second makes the policy untrue, so only the second is collected. The policy
 * page itself links to Cloudflare's, and that must not be a finding.
 *
 * ⚠️ READ FROM THE RENDERED HTML, never from the source that produces it. A
 * host can arrive from a template, a dependency's markup, a stylesheet or an
 * author's post, and only the bytes a reader is served contain all of them.
 * Two places that is checked, because a post body exists in two:
 *
 *   - tests/guard-privacy.test.ts runs it over renderPost's output for a corpus
 *     with every node type, including a real image and its srcset
 *   - src/guards/cli-privacy.ts runs it over the running container's pages and
 *     the stylesheets they link — the chrome no post renderer produces
 *
 * ⛔ What it cannot see: anything Cloudflare injects at the edge (a beacon, an
 * email-obfuscation script). Those change no file here. Measured 2026-10-19:
 * nothing is injected. Turning a Cloudflare feature on is a policy change, and
 * so say my notes on it.
 */

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];

export interface Contact {
  url: string;
  /** How the browser is asked: `img[src]`, `link[rel=stylesheet]`, `css url()`. */
  via: string;
}

/**
 * The `rel` values a browser FETCHES for. `canonical`, `alternate` and `author`
 * are metadata a crawler reads and the reader's browser does not request.
 */
const FETCHING_RELS = new Set([
  'stylesheet',
  'preload',
  'modulepreload',
  'prefetch',
  'preconnect',
  'dns-prefetch',
  'icon',
  'shortcut',
  'apple-touch-icon',
  'manifest',
  'prerender',
]);

/** element → the attributes whose value the browser fetches. */
const URL_ATTRIBUTES: Record<string, string[]> = {
  img: ['src', 'srcset'],
  source: ['src', 'srcset'],
  script: ['src'],
  iframe: ['src'],
  frame: ['src'],
  embed: ['src'],
  object: ['data'],
  video: ['src', 'poster'],
  audio: ['src'],
  track: ['src'],
  input: ['src'],
  // ⚠️ A form's action is a request only on submit, so it is closer to a link.
  // It is collected anyway: a search box posting to someone else's server is a
  // third party seeing what a reader typed, which is the policy's business.
  form: ['action'],
};

function attr(element: Element, name: string): string | null {
  return element.attrs.find((a) => a.name === name)?.value ?? null;
}

/** Every url in a srcset — ALL candidates, since any one may be the one fetched. */
export function srcsetUrls(value: string): string[] {
  return value
    .split(',')
    .map((candidate) => candidate.trim().split(/\s+/)[0] ?? '')
    .filter(Boolean);
}

/** `url(…)` and `@import "…"` in a stylesheet or a style attribute. */
export function cssUrls(css: string): string[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const urls: string[] = [];
  for (const match of withoutComments.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) {
    urls.push(match[2]!.trim());
  }
  for (const match of withoutComments.matchAll(/@import\s+(['"])([^'"]+)\1/gi)) {
    urls.push(match[2]!.trim());
  }
  return urls;
}

function textOf(element: Element): string {
  return element.childNodes
    .map((child) => ('value' in child && child.nodeName === '#text' ? child.value : ''))
    .join('');
}

export function contactsIn(html: string): Contact[] {
  const contacts: Contact[] = [];
  const add = (url: string, via: string) => {
    // ⚠️ Not a request at all: a fragment, or a data: url carried in the page.
    if (url === '' || url.startsWith('#') || url.startsWith('data:')) return;
    contacts.push({ url, via });
  };

  const walk = (node: Node): void => {
    if ('tagName' in node) {
      const element = node as Element;
      const tag = element.tagName;

      for (const name of URL_ATTRIBUTES[tag] ?? []) {
        const value = attr(element, name);
        if (value === null) continue;
        if (name === 'srcset') srcsetUrls(value).forEach((url) => add(url, `${tag}[srcset]`));
        else add(value.trim(), `${tag}[${name}]`);
      }

      if (tag === 'link') {
        const rels = (attr(element, 'rel') ?? '').toLowerCase().split(/\s+/);
        const fetching = rels.find((rel) => FETCHING_RELS.has(rel));
        const href = attr(element, 'href');
        if (fetching && href) add(href.trim(), `link[rel=${fetching}]`);
      }

      if (tag === 'meta' && (attr(element, 'http-equiv') ?? '').toLowerCase() === 'refresh') {
        const target = (attr(element, 'content') ?? '').match(/url\s*=\s*(.+)$/i)?.[1];
        if (target) add(target.trim().replace(/^['"]|['"]$/g, ''), 'meta[refresh]');
      }

      const style = attr(element, 'style');
      if (style) cssUrls(style).forEach((url) => add(url, `${tag}[style] url()`));
      if (tag === 'style') cssUrls(textOf(element)).forEach((url) => add(url, 'style url()'));
    }

    if ('childNodes' in node) node.childNodes.forEach(walk);
    // ⚠️ <template> keeps its children in a separate fragment.
    if ('content' in node && node.content) walk(node.content as Node);
  };

  walk(parse(html) as unknown as Node);
  return contacts;
}

/** Does the page link to /privacy? Guard 3's way-in check. */
export function linksToPrivacy(html: string): boolean {
  let found = false;
  const walk = (node: Node): void => {
    if (found) return;
    if ('tagName' in node && node.tagName === 'a' && attr(node as Element, 'href') === '/privacy') {
      found = true;
      return;
    }
    if ('childNodes' in node) node.childNodes.forEach(walk);
  };
  walk(parse(html) as unknown as Node);
  return found;
}

export interface Scanned {
  /** Where it came from, for the message: `/posts/x`, `/post.css`. */
  path: string;
  contacts: Contact[];
}

export interface PrivacyVerdict {
  ok: boolean;
  findings: string[];
  /** host → how many times it was seen, so a reading of "all allowed" shows its working. */
  hosts: Map<string, number>;
}

export interface PrivacyCheck {
  scanned: Scanned[];
  /** Resolves relative urls. Its host is "self" — in CI, `127.0.0.1:3000`. */
  origin: string;
  /**
   * ⚠️ The site's PUBLIC host, also "self". The probe runs at 127.0.0.1, and a
   * page may still name blog.yoursite.example absolutely; both are this site. It is also
   * the name the policy is checked for — it cannot be expected to say 127.0.0.1.
   */
  siteHost: string;
  /** The hosts beyond self a reader's browser may be sent to. */
  allowed: readonly string[];
  /** The policy page's text. Every host actually contacted must appear in it. */
  policy: string;
  /** ⛔ The control: fewer contacts than this means the scan read nothing. */
  minimumContacts: number;
}

export function checkPrivacy({
  scanned,
  origin,
  siteHost,
  allowed,
  policy,
  minimumContacts,
}: PrivacyCheck): PrivacyVerdict {
  const self = new Set([new URL(origin).host, siteHost]);
  const findings: string[] = [];
  const hosts = new Map<string, number>();
  let total = 0;

  for (const { path, contacts } of scanned) {
    for (const { url, via } of contacts) {
      total++;
      let host: string;
      try {
        const parsed = new URL(url, origin);
        // ⛔ Not http(s) and not a fragment or data: — `javascript:`, `ftp:`. Not a
        // host to allow, and not something a page here should ever ask for.
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          findings.push(`${path}: ${via} asks for ${url}, which is not http(s)`);
          continue;
        }
        host = parsed.host;
      } catch {
        findings.push(`${path}: ${via} has a url that does not parse: ${url}`);
        continue;
      }
      hosts.set(host, (hosts.get(host) ?? 0) + 1);
      if (!self.has(host) && !allowed.includes(host)) {
        findings.push(`${path}: ${via} sends a reader's browser to ${host} (${url}), which the policy does not allow`);
      }
    }
  }

  // ⛔ THE CONTROL. A parser that stopped matching finds nothing, and "no
  // foreign host" is then trivially true.
  if (total < minimumContacts) {
    findings.push(`only ${total} contacts found, expected at least ${minimumContacts} — the scan read nothing`);
  }

  // ⭐ The policy names every PERMITTED host a reader is actually sent to. An
  // allowed host nothing uses need not be named; one that is used must be.
  // ⚠️ Not a host that is already a finding: naming a tracker in the policy
  // would not make it acceptable, and reporting it twice hides which rule broke.
  const named = new Set(
    [...hosts.keys()]
      .filter((host) => self.has(host) || allowed.includes(host))
      .map((host) => (self.has(host) ? siteHost : host)),
  );
  for (const host of named) {
    if (!policy.includes(host)) findings.push(`${host} is contacted but the privacy policy does not name it`);
  }

  return { ok: findings.length === 0, findings, hosts };
}

/**
 * ⭐ #218. The LISTING pages a reader can reach from the posts already scanned —
 * one of each kind, found by following real links rather than typed in, so a
 * kind of page that exists gets scanned without anybody remembering to add it.
 *
 * ⛔ The scan used to be the home page, search, the policy, a 404 and the posts:
 * a tag page, a category, a folder and a post read THROUGH a folder are all
 * pages a reader loads, and none of them had ever been looked at.
 */
export const LISTING_KINDS: [string, RegExp][] = [
  ['tag', /^\/tags\/[^/?#]+$/],
  ['category', /^\/categories\/[^/?#]+$/],
  // ⭐ #305. The indexes. ⛔ cli-privacy.ts said its loop found /folders; no pattern here
  // matched it, so it never had.
  ['tag index', /^\/tags$/],
  ['category index', /^\/categories$/],
  ['folder index', /^\/folders$/],
  ['folder', /^\/folders\/[^/?#]+$/],
  // ⭐ #348. Another root layout, so another set of scripts and stylesheets to have looked at.
  ['Chinese home', /^\/zh$/],
  ['Chinese post', /^\/zh\/posts\/[^/?#]+$/],
  ['post in a folder', /^\/posts\/[^/?#]+\?folder=[^&#]+$/],
];

export function listingPagesIn(htmls: string[]): string[] {
  const found = new Map<string, string>();
  const walk = (node: Node): void => {
    if ('tagName' in node && node.tagName === 'a') {
      const href = attr(node as Element, 'href');
      if (href) {
        for (const [kind, pattern] of LISTING_KINDS) {
          if (!found.has(kind) && pattern.test(href)) found.set(kind, href);
        }
      }
    }
    if ('childNodes' in node) node.childNodes.forEach(walk);
  };
  for (const html of htmls) {
    if (found.size === LISTING_KINDS.length) break;
    walk(parse(html) as unknown as Node);
  }
  return [...found.values()];
}
