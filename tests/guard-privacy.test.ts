import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { editorExtensions } from '../src/editor/extensions';
import { renderPost } from '../src/render/publish';
import { DEFAULT_MEDIA_HOST } from '../src/media/host';
import { IMAGE_PATHS_IGNORE } from '../src/lib/image-paths';
import { checkPrivacy, contactsIn, cssUrls, linksToPrivacy, listingPagesIn, srcsetUrls } from '../src/guards/privacy';
import type { PrivacyCheck } from '../src/guards/privacy';
import { ALLOWED_HOSTS, POLICY_SOURCE, SITE_HOST } from '../src/guards/cli-privacy-config';

/**
 * ⭐ Guard 3, the post-body half (#241). The container half — the layout, the
 * scripts, the stylesheets — is src/guards/cli-privacy.ts, which image.yml runs
 * against the built image. Two halves because a post body exists in two places:
 * the renderer that produces it here, and the page that serves it there.
 */

const IMAGE = `https://${DEFAULT_MEDIA_HOST}/posts/2026/09/01ABCDEFGHJKMNPQRSTVWXYZ01.png`;
const t = (text: string, marks?: unknown[]) => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const p = (...content: unknown[]) => ({ type: 'paragraph', content });

/**
 * ⛔ EVERY NODE PUBLISH CAN EMIT, in one document, through the real renderer.
 * A corpus of paragraphs would pass against a renderer that put a tracker in
 * every table.
 */
const EVERYTHING = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [t('A heading')] },
    p(
      t('Plain, '),
      t('bold', [{ type: 'bold' }]),
      t(', a link out', [{ type: 'link', attrs: { href: 'https://example.com/elsewhere' } }]),
      t(', coloured', [{ type: 'textStyle', attrs: { color: '#a3b7c1' } }]),
      t(', highlighted', [{ type: 'highlight', attrs: { color: '#fef08a' } }]),
      { type: 'inlineMath', attrs: { latex: 'x^2' } },
      { type: 'hardBreak' },
      t('after a break'),
    ),
    { type: 'blockquote', content: [p(t('Quoted'))] },
    { type: 'codeBlock', attrs: { language: 'ts' }, content: [t('const x = 1;')] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('one'))] }] },
    { type: 'orderedList', content: [{ type: 'listItem', content: [p(t('first'))] }] },
    { type: 'horizontalRule' },
    {
      type: 'blogImage',
      attrs: { src: IMAGE, alt: 'A photograph', caption: 'A caption', width: 1600, height: 1000, size: 'full' },
    },
    { type: 'callout', attrs: { kind: 'note' }, content: [p(t('A callout'))] },
    // ⭐ #245. Unfetched, so a plain link: a link is not a contact.
    { type: 'linkEmbed', attrs: { url: 'https://example.org/elsewhere' } },
    {
      type: 'details',
      content: [
        { type: 'detailsSummary', content: [t('More')] },
        { type: 'detailsContent', content: [p(t('Hidden'))] },
      ],
    },
    { type: 'blockMath', attrs: { latex: '\\sum_{i=1}^n i' } },
    {
      type: 'table',
      content: [
        { type: 'tableRow', content: [{ type: 'tableHeader', content: [p(t('H'))] }] },
        { type: 'tableRow', content: [{ type: 'tableCell', content: [p(t('C'))] }] },
      ],
    },
  ],
};

function nodeTypesIn(node: unknown, into = new Set<string>()): Set<string> {
  const n = node as { type?: string; content?: unknown[] };
  if (n.type) into.add(n.type);
  n.content?.forEach((child) => nodeTypesIn(child, into));
  return into;
}

const BASE: Omit<PrivacyCheck, 'scanned'> = {
  origin: 'http://127.0.0.1:3000',
  siteHost: SITE_HOST,
  allowed: ALLOWED_HOSTS,
  policy: `${SITE_HOST} ${DEFAULT_MEDIA_HOST}`,
  minimumContacts: 1,
};

const verdictFor = (html: string, overrides: Partial<PrivacyCheck> = {}) =>
  checkPrivacy({ ...BASE, scanned: [{ path: '/fixture', contacts: contactsIn(html) }], ...overrides });

describe('the corpus — the control for the corpus test', () => {
  it('⛔ uses every node the schema has', () => {
    const schemaNodes = Object.keys(getSchema(editorExtensions).nodes).sort();
    expect([...nodeTypesIn(EVERYTHING)].sort()).toEqual(schemaNodes);
  });
});

describe('a published post body sends a reader nowhere the policy does not name', () => {
  it('passes, over the real renderer output for every node', async () => {
    const { html } = await renderPost(EVERYTHING);
    const verdict = verdictFor(html);
    expect(verdict.findings).toEqual([]);
  });

  /**
   * ⛔ THE ALLOWED HOST MUST BE SEEN, not just allowed — the `lang`/`colspan`
   * lesson. If the scanner stopped reading src and srcset, the test above would
   * pass against a body with no image in it at all.
   */
  it('and it SEES the image: the original and all four variants, on the media host', async () => {
    const { html } = await renderPost(EVERYTHING);
    const media = contactsIn(html).filter((c) => new URL(c.url).host === DEFAULT_MEDIA_HOST);
    expect(media.map((c) => c.via).sort()).toEqual([
      'img[src]',
      'img[srcset]',
      'img[srcset]',
      'img[srcset]',
      'img[srcset]',
    ]);
  });

  it('a link out is NOT a contact — the browser only goes there if I click', async () => {
    const { html } = await renderPost(EVERYTHING);
    expect(html).toContain('href="https://example.com/elsewhere"');
    expect(contactsIn(html).some((c) => c.url.includes('example.com'))).toBe(false);
  });
});

describe('each way a page can send a browser elsewhere is caught', () => {
  /**
   * ⛔ One fixture per rule, each failing ONLY its own rule. Every one of these
   * is a real way a third party gets into a reader's browser.
   */
  it.each([
    ['img[src]', '<img src="https://tracker.example/pixel.gif">'],
    ['img[srcset]', `<img src="${IMAGE}" srcset="${IMAGE} 400w, https://cdn.example/a.webp 800w">`],
    ['source[srcset]', '<picture><source srcset="https://cdn.example/a.avif"></picture>'],
    ['script[src]', '<script src="https://cdn.example/lib.js"></script>'],
    ['link[rel=stylesheet]', '<link rel="stylesheet" href="https://fonts.example/css">'],
    ['link[rel=preconnect]', '<link rel="preconnect" href="https://fonts.example">'],
    ['link[rel=icon]', '<link rel="icon" href="https://cdn.example/favicon.ico">'],
    ['iframe[src]', '<iframe src="https://www.youtube.com/embed/x"></iframe>'],
    ['video[poster]', '<video poster="https://cdn.example/p.jpg"></video>'],
    ['form[action]', '<form action="https://search.example/q"></form>'],
    ['meta[refresh]', '<meta http-equiv="refresh" content="0; url=https://elsewhere.example/">'],
    ['div[style] url()', '<div style="background: url(https://cdn.example/bg.png)"></div>'],
    ['style url()', '<style>@import "https://fonts.example/a.css";</style>'],
  ])('%s', (via, html) => {
    const verdict = verdictFor(html);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings).toHaveLength(1);
    expect(verdict.findings[0]).toContain(via);
  });

  it('a javascript: url is a finding, not a host', () => {
    expect(verdictFor('<iframe src="javascript:alert(1)"></iframe>').findings[0]).toContain('not http(s)');
  });

  it('metadata a browser does not fetch is not a contact', () => {
    const html =
      '<link rel="canonical" href="https://elsewhere.example/">' +
      '<link rel="alternate" href="https://elsewhere.example/feed">' +
      '<meta property="og:image" content="https://elsewhere.example/og.png">';
    expect(contactsIn(html)).toEqual([]);
  });
});

describe('the policy names every host actually contacted', () => {
  it('passes when it does', () => {
    expect(verdictFor(`<img src="${IMAGE}">`).ok).toBe(true);
  });

  it('fails when the media host is used and the policy does not say so', () => {
    const verdict = verdictFor(`<img src="${IMAGE}">`, { policy: SITE_HOST });
    expect(verdict.findings).toEqual([`${DEFAULT_MEDIA_HOST} is contacted but the privacy policy does not name it`]);
  });

  /** ⚠️ The probe runs at 127.0.0.1; the policy is checked for the public name. */
  it('self is named by its public host, not the address the probe used', () => {
    const verdict = verdictFor('<script src="/_next/static/a.js"></script>', { policy: '' });
    expect(verdict.findings).toEqual([`${SITE_HOST} is contacted but the privacy policy does not name it`]);
  });
});

describe('the controls inside the verdict', () => {
  it('⛔ a scan that found nothing fails, however clean it looks', () => {
    const verdict = verdictFor('<p>no requests at all</p>', { minimumContacts: 3 });
    expect(verdict.ok).toBe(false);
    expect(verdict.findings[0]).toContain('the scan read nothing');
  });
});

describe('the parsers, on their own', () => {
  it('srcset gives every candidate', () => {
    expect(srcsetUrls('a.webp 400w, b.webp 800w,c.webp 1200w')).toEqual(['a.webp', 'b.webp', 'c.webp']);
  });

  it('css urls, quoted or not, and imports — but not inside comments', () => {
    expect(cssUrls('a{background:url(x.png)} b{background:url("y.png")} /* url(z.png) */ @import \'w.css\';')).toEqual([
      'x.png',
      'y.png',
      'w.css',
    ]);
  });

  it('finds the privacy link, and only the real one', () => {
    expect(linksToPrivacy('<footer><a href="/privacy">Privacy</a></footer>')).toBe(true);
    expect(linksToPrivacy('<p>see /privacy</p><a href="/privacy-old">x</a>')).toBe(false);
  });
});

describe('the policy itself', () => {
  const source = readFileSync(POLICY_SOURCE, 'utf8');

  /**
   * ⛔ Never put the privacy page in paths-ignore, or guard 3 goes
   * blind in exactly the direction it exists to cover. Asserted against the
   * denylist CI really uses — `**\/*.md` would match a policy written as markdown.
   */
  it('is not ignored by CI', () => {
    expect(IMAGE_PATHS_IGNORE.filter((pattern) => matchesGlob(POLICY_SOURCE, pattern))).toEqual([]);
  });

  it('control: the denylist does match a markdown file, so the check above can fail', () => {
    expect(IMAGE_PATHS_IGNORE.some((pattern) => matchesGlob('src/app/(public)/privacy/page.md', pattern))).toBe(true);
  });

  it('names its hosts from the same constants the guard checks against', () => {
    expect(source).toMatch(/\{DEFAULT_MEDIA_HOST\}/);
  });
});

describe('listingPagesIn — the listings a reader can reach (#218)', () => {
  const POST = `<a href="/tags/maths">Maths</a><a href="/tags/rust">Rust</a>
    <a href="/categories/life">Life</a><a href="/folders/start-here">Start here</a>
    <a href="/posts/b?folder=start-here" rel="next">B</a><a href="/privacy">Privacy</a>`;

  it('finds ONE of each kind, the first it meets', () => {
    expect(listingPagesIn([POST])).toEqual([
      '/tags/maths',
      '/categories/life',
      '/folders/start-here',
      '/posts/b?folder=start-here',
    ]);
  });

  /** ⛔ The patterns are exact: a bare post is not "a post in a folder". */
  it('⛔ finds the indexes the archive links to, each as its own kind (#305)', () => {
    const ARCHIVE = '<a href="/categories">Categories</a><a href="/tags">Tags</a><a href="/folders">Folders</a>';
    expect(listingPagesIn([ARCHIVE, POST])).toEqual(expect.arrayContaining(['/categories', '/tags', '/folders', '/tags/maths']));
  });

  it('⭐ follows the link to the Chinese, and looks at one post there (#348)', () => {
    expect(listingPagesIn(['<a href="/zh">中文</a>', '<a href="/zh/posts/a">a</a><a href="/zh/posts/b">b</a><a href="/zhx">x</a>'])).toEqual(['/zh', '/zh/posts/a']);
  });

  it('does not mistake a bare post or a query on something else for one', () => {
    expect(listingPagesIn(['<a href="/posts/b">B</a><a href="/tags?sort=title">All</a><a href="/tags/x?folder=y">x</a>'])).toEqual([]);
  });

  it('reads links, not text — a url in a paragraph is not a page a reader is sent to', () => {
    expect(listingPagesIn(['<p>/tags/maths</p>'])).toEqual([]);
  });

  it('looks across every page it is given', () => {
    expect(listingPagesIn(['<a href="/tags/a">a</a>', '<a href="/folders/f">f</a>'])).toEqual(['/tags/a', '/folders/f']);
  });
});
