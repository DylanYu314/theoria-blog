import { describe, expect, it } from 'vitest';
import { parse } from 'parse5';
import { renderPost, PublishRejected } from '../src/render/publish';
import type { EmbedView } from '../src/embeds/resolve';
import { contactsIn } from '../src/guards/privacy';

/**
 * ⭐ #245. THE PIPELINE'S LAST STAGE: what renderPost returns, after the sanitiser.
 * ⛔ An allowlist needs a test that the allowed thing SURVIVES (2026-09-17):
 * `data-video` on the list and stripped from the page would be a player that never
 * plays, with every unit test green.
 */

const ARTICLE = 'https://example.org/post';
const VIDEO = 'https://youtu.be/dQw4w9WgXcQ';
const THUMB = 'https://img.yoursite.example/embeds/aaaa-bbbb.webp';

const docWith = (...urls: string[]) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Before.' }] }, ...urls.map((url) => ({ type: 'linkEmbed', attrs: { url } }))],
});

const card: EmbedView = {
  url: ARTICLE,
  kind: 'link',
  videoId: null,
  title: 'A good <article>',
  description: 'About "things" & more.',
  siteName: 'Example',
  thumbnailUrl: THUMB,
};
const video: EmbedView = { url: VIDEO, kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'A video', description: null, siteName: 'YouTube', thumbnailUrl: THUMB };

const render = async (views: EmbedView[], ...urls: string[]) =>
  (await renderPost(docWith(...urls), { embeds: new Map(views.map((v) => [v.url, v])) })).html;

describe('a card survives the sanitiser whole', () => {
  it('link, thumbnail, title, description, site — text escaped, not interpreted', async () => {
    const html = await render([card], ARTICLE);
    expect(html).toContain('<figure data-type="linkEmbed" class="embed embed-link">');
    expect(html).toMatch(/<a class="embed-card" href="https:\/\/example\.org\/post"[^>]*>/);
    expect(html).toContain(`<img class="embed-thumb" src="${THUMB}"`);
    expect(html).toContain('<span class="embed-title">A good &lt;article&gt;</span>');
    expect(html).toContain('About "things" &amp; more.');
    expect(html).toContain('<span class="embed-site">Example</span>');
    expect(html).not.toContain('<article>');
  });
});

describe('a YouTube facade survives, and contacts nobody', () => {
  it('the video id rides on data-video, and the fallback is an ordinary link', async () => {
    const html = await render([video], VIDEO);
    expect(html).toContain('data-video="dQw4w9WgXcQ"');
    expect(html).toMatch(/<a class="embed-play" href="https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ"/);
    expect(html).not.toContain('<iframe');
  });

  /**
   * ⛔ Guard 3's own scanner over the rendered post: the only host a reader's browser
   * is sent to is the media host. Links are not contacts; the iframe does not exist.
   */
  it('guard 3 sees only img.yoursite.example in a post with both kinds', async () => {
    const html = await render([card, video], ARTICLE, VIDEO);
    const hosts = new Set(contactsIn(html).map(({ url }) => new URL(url, 'https://blog.yoursite.example').host));
    expect([...hosts]).toEqual(['img.yoursite.example']);
  });
});

describe('when there is no card', () => {
  it('a url nothing was fetched for is a plain link — not a broken card', async () => {
    const html = await render([], ARTICLE);
    expect(html).toContain('<p class="embed-fallback"><a href="https://example.org/post"');
    expect(html).not.toContain('embed-card');
  });

  /** ⛔ Ours or none: a thumbnail on any other host is dropped, never shown. */
  it('a thumbnail that is not on the media host is dropped, the card kept', async () => {
    const html = await render([{ ...card, thumbnailUrl: 'https://tracker.example/pixel.gif' }], ARTICLE);
    expect(html).not.toContain('tracker.example');
    expect(html).toContain('embed-card');
  });

  it('a malformed video id is not put in an attribute — it becomes a card', async () => {
    const html = await render([{ ...video, videoId: '"><script>x' }], VIDEO);
    expect(html).not.toContain('data-video');
    expect(html).not.toContain('<script');
  });
});

describe('the document is checked like any other node', () => {
  it.each(['javascript:alert(1)', 'ftp://example.org/', 'not a url'])('an embed of %j is refused at publish', async (url) => {
    await expect(renderPost(docWith(url))).rejects.toBeInstanceOf(PublishRejected);
  });

  it('control: the same document with an http(s) url publishes', async () => {
    await expect(renderPost(docWith(ARTICLE))).resolves.toBeTruthy();
  });

  it('the html parses, and the card is one element, not a run of loose tags', async () => {
    const html = await render([card], ARTICLE);
    const tree = parse(html);
    expect(JSON.stringify(tree, (k, v) => (k === 'parentNode' ? undefined : v))).toContain('"nodeName":"figure"');
  });
});
