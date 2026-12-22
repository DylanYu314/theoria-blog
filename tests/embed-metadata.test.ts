import { describe, expect, it } from 'vitest';
import { MAX_TITLE, pageMeta, youtubeId } from '../src/embeds/metadata';

/** ⭐ #245. What a page says about itself, and which links are YouTube. */

describe('youtubeId', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s', 'dQw4w9WgXcQ'],
    ['https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?si=abc', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
  ])('%s is %s', (url, id) => {
    expect(youtubeId(url)).toBe(id);
  });

  /** ⛔ The other direction: things that mention YouTube and are not a video. */
  it.each([
    'https://evil.example/?u=youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ"><script>',
    'https://www.youtube.com/channel/UCabc',
    'javascript:alert(1)//youtu.be/dQw4w9WgXcQ',
    'not a url',
  ])('%s is not a video', (url) => {
    expect(youtubeId(url)).toBeNull();
  });
});

describe('pageMeta', () => {
  const PAGE = 'https://example.org/articles/one';

  it('Open Graph first, made absolute', () => {
    const html = `<html><head><title>Fallback</title>
      <meta property="og:title" content="The real title">
      <meta property="og:description" content="What it is about.">
      <meta property="og:site_name" content="Example">
      <meta property="og:image" content="/img/card.png"></head></html>`;
    expect(pageMeta(html, PAGE)).toEqual({
      title: 'The real title',
      description: 'What it is about.',
      siteName: 'Example',
      image: 'https://example.org/img/card.png',
    });
  });

  it('then Twitter, then <title> and the plain description', () => {
    const html = `<head><title> Plain   title </title><meta name="description" content="Plain description">
      <meta name="twitter:image" content="https://cdn.example.org/t.jpg"></head>`;
    expect(pageMeta(html, PAGE)).toMatchObject({
      title: 'Plain title',
      description: 'Plain description',
      image: 'https://cdn.example.org/t.jpg',
    });
  });

  it('a page that says nothing gives nothing — not "undefined", not an empty string', () => {
    expect(pageMeta('<html><body>hi</body></html>', PAGE)).toEqual({ title: null, description: null, siteName: null, image: null });
  });

  /** ⛔ Text a stranger wrote stays text — and an image that is not http(s) is no image. */
  it('markup in a title is kept as text, and a javascript: image is dropped', () => {
    const html = `<head><meta property="og:title" content="&lt;script&gt;x&lt;/script&gt; hi">
      <meta property="og:image" content="javascript:alert(1)"></head>`;
    const meta = pageMeta(html, PAGE);
    expect(meta.title).toBe('<script>x</script> hi');
    expect(meta.image).toBeNull();
  });

  it('a title longer than the limit is cut with an ellipsis', () => {
    const title = pageMeta(`<title>${'x'.repeat(500)}</title>`, PAGE).title!;
    expect([...title]).toHaveLength(MAX_TITLE);
    expect(title.endsWith('…')).toBe(true);
  });

  it('an inline SVG’s <title> is not the page’s', () => {
    expect(pageMeta('<body><svg><title>icon</title></svg><title>Page</title></body>', PAGE).title).toBe('Page');
  });
});
