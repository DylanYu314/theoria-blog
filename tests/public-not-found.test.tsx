import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import RootNotFound from '../src/app/global-not-found';
import AdminNotFound from '../src/app/(admin)/admin/not-found';
import PublicNotFound from '../src/app/(public)/not-found';

/**
 * ⭐ #250. A reader at a dead link had no way back: Next's default 404 carried
 * no links at all, because a url matching no route never reaches the `(public)`
 * layout where the visitor nav lives.
 *
 * ⚠️ These render the components; what ROUTES to which one was measured against
 * `next start`, since only the router knows — `/nonsense` and `/zzz/other` 404 at
 * 8,071 identical bytes with the nav in the html, and `/posts/<missing>` draws
 * exactly one nav in Chromium.
 */

const root = renderToStaticMarkup(<RootNotFound />);
const inside = renderToStaticMarkup(<PublicNotFound />);

describe('the root 404 — a url that matches no route', () => {
  it.each([
    ['home', /<a href="\/">Home<\/a>/],
    ['search', /<a href="\/search">Search<\/a>/],
    ['rss', /<a href="\/rss.xml">RSS<\/a>/],
    ['the stylesheet', /<link rel="stylesheet" href="\/post.css\?v=[^"]+"\/>/],
    ['a search box that goes to /search', /<form[^>]*action="\/search"[^>]*method="get"/],
  ])('has %s', (_name, pattern) => {
    expect(root).toMatch(pattern);
  });

  /** ⛔ #139: a logged-out /admin path is rewritten to this page. */
  it('never links into /admin', () => {
    expect(root).not.toMatch(/href="\/admin/);
  });

  /**
   * ⛔ The measurement this rule comes from: rendered per request, Next embeds
   * the url's path segments, so two missing urls stop being the same bytes and
   * a logged-out /admin path is distinguishable again. A database read is what
   * would force that, so the root 404 must not reach for one.
   */
  it('stays prerendered: it reads neither the database nor the request', () => {
    const source = readFileSync('src/app/global-not-found.tsx', 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(source).not.toMatch(/from '@\/db\/client'|from 'next\/server'|from 'next\/headers'|paletteStylesheet|force-dynamic/);
  });
});

describe('the 404 inside a public page — notFound() from /posts/<missing>', () => {
  it('says what happened', () => {
    expect(inside).toContain('<h1>Nothing here</h1>');
  });

  /**
   * ⛔ The control that matters. The `(public)` layout already draws the nav
   * around this, and drawing it again put TWO on the page — measured in Chromium
   * before this boundary existed.
   */
  it('does NOT draw the nav, because the layout around it already has', () => {
    expect(inside).not.toContain('class="sitenav"');
    expect(root).toContain('class="sitenav"');
  });

  it('says the same thing as the root 404', () => {
    expect(root).toContain(inside);
  });
});

/** ⛔ #348. A missing post in the admin fell to Next's bare page when the root 404 moved. */
describe('the 404 inside the admin', () => {
  const html = renderToStaticMarkup(<AdminNotFound />);
  it('has a way back, and the stylesheet', () => {
    expect(html).toMatch(/<a href="\/">Home<\/a>/);
    expect(html).toMatch(/<link rel="stylesheet" href="\/post.css/);
  });
  it('⛔ and names no admin page, for a stranger with a made-up cookie', () => expect(html).not.toMatch(/href="\/admin/));
});
