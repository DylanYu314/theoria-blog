import { describe, expect, it } from 'vitest';
import { PublishRejected, renderPost } from '../src/render/publish';
import { DEFAULT_MEDIA_HOST, isMediaUrl } from '../src/media/host';
import { VARIANT_WIDTHS } from '../src/media/variants';
import { everyCandidateIsMedia, sanitizeHtml } from '../src/render/sanitize';

const MEDIA_OTHER = 'https://evil.com';

/**
 * ⭐ Issue #112. The whole chain — document → schema → attrs → render →
 * sanitise → the html a reader gets.
 *
 * ⛔ Every assertion below reads the LAST stage. Three image-adjacent bugs in
 * this project were a correct function behind a sanitiser that deleted its
 * output: <mark>, then lang/colspan/display, then the highlight that made words
 * vanish. A unit test on the renderer would have passed through all three.
 */

const SRC = `https://${DEFAULT_MEDIA_HOST}/posts/2026/09/01ABCDEFGHJKMNPQRSTVWXYZ01.png`;

const image = (overrides: Record<string, unknown> = {}) => ({
  type: 'doc',
  content: [
    {
      type: 'blogImage',
      attrs: {
        src: SRC,
        alt: 'A photograph',
        caption: 'The caption',
        width: 1600,
        height: 1000,
        blurhash: 'L3Eye}y:Xeuf?bkBfikBfQfQfQfQ',
        size: 'full',
        ...overrides,
      },
    },
  ],
});

describe('an image survives to the published page', () => {
  it('⛔ the control - the figure, the img and the caption are all still there', async () => {
    // Every assertion below is trivially true of html that lost the element.
    const { html } = await renderPost(image());
    expect(html).toContain('<figure');
    expect(html).toContain('<img');
    expect(html).toContain('<figcaption>');
    expect(html).toContain('The caption');
  });

  /**
   * ⛔ THE ATTRIBUTES MUST SURVIVE, not merely be allowlisted. `lang`, `colspan`
   * and `display` were all on the allowlist and all being stripped, two of them
   * for weeks, because ALLOWED_URI_REGEXP deletes any attribute whose value is
   * not a URL. Every one of these has a non-URL value.
   */
  it.each(['alt=', 'width="1600"', 'height="1000"', 'loading="lazy"', 'decoding="async"', 'sizes=', 'data-blurhash=', 'data-size='])(
    '%s survives the sanitiser',
    async (fragment) => {
      const { html } = await renderPost(image());
      expect(html).toContain(fragment);
    },
  );

  it('carries a srcset across every variant width', async () => {
    const { html } = await renderPost(image());
    for (const width of VARIANT_WIDTHS) {
      expect(html, `no ${width}w candidate`).toContain(`${width}w`);
    }
    expect(html).toContain('-400.webp');
  });

  /** ⚠️ Explicit dimensions, or every image is layout shift a reader feels. */
  it('reserves the box with intrinsic dimensions', async () => {
    const { html } = await renderPost(image());
    expect(html).toMatch(/width="1600"[^>]*height="1000"|height="1000"[^>]*width="1600"/);
  });
});

/** The candidates of the one srcset in the html, as `<file> <width>w`, file only. */
function candidates(html: string): string[] | null {
  const srcset = /srcset="([^"]*)"/.exec(html)?.[1];
  if (srcset === undefined) return null;
  return srcset.split(',').map((c) => c.trim().replace(/^.*\//, ''));
}

describe('⛔ #334 the srcset offers only what was WRITTEN', () => {
  /**
   * ⛔ A browser that picks a candidate which was never written shows nothing — it
   * does not fall back to src. Measured in Chromium and Firefox: naturalWidth 0, a
   * grey box. So every expectation here is a literal list, never VARIANT_WIDTHS
   * filtered by the rule under test.
   */
  it('⭐ the control — an original wider than every variant offers all four and not itself', async () => {
    const { html } = await renderPost(image({ width: 4167, height: 4167 }));
    expect(candidates(html)).toEqual([
      '01ABCDEFGHJKMNPQRSTVWXYZ01-400.webp 400w',
      '01ABCDEFGHJKMNPQRSTVWXYZ01-800.webp 800w',
      '01ABCDEFGHJKMNPQRSTVWXYZ01-1200.webp 1200w',
      '01ABCDEFGHJKMNPQRSTVWXYZ01-1600.webp 1600w',
    ]);
  });

  it('a 1000px original offers 400 and 800 — and itself, the sharpest there is', async () => {
    const { html } = await renderPost(image({ width: 1000, height: 750 }));
    expect(candidates(html)).toEqual([
      '01ABCDEFGHJKMNPQRSTVWXYZ01-400.webp 400w',
      '01ABCDEFGHJKMNPQRSTVWXYZ01-800.webp 800w',
      '01ABCDEFGHJKMNPQRSTVWXYZ01.png 1000w',
    ]);
  });

  it('an original exactly a variant wide is not offered twice at that width', async () => {
    const { html } = await renderPost(image({ width: 800, height: 600 }));
    expect(candidates(html)).toEqual([
      '01ABCDEFGHJKMNPQRSTVWXYZ01-400.webp 400w',
      '01ABCDEFGHJKMNPQRSTVWXYZ01-800.webp 800w',
    ]);
  });

  /**
   * ⚠️ An EMPTY result, so the control first: the src is still there. Without a
   * width nothing says which variants exist, and src always does.
   */
  it('an image with no recorded width gets no srcset, and keeps its src', async () => {
    const { html } = await renderPost(image({ width: 0, height: 0 }));
    expect(html).toContain(`src="${SRC}"`);
    expect(candidates(html)).toBeNull();
  });
});

describe('⛔ a foreign src is REJECTED, not stripped', () => {
  /**
   * ⛔ Rejection beats filtering, and the reason is not security first: a
   * silently rewritten src is a post that says something I did not write. An
   * image node whose src can be any URL also puts a third-party request in a
   * reader's browser — what the privacy policy will claim does not happen.
   */
  it.each([
    'https://evil.com/tracker.png',
    'http://img.yoursite.example/x.png',
    'https://img.yoursite.example.evil.com/x.png',
    'https://evil.com/?x=img.yoursite.example',
    'javascript:alert(1)',
    'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    '//img.yoursite.example/x.png',
  ])('%s does not publish', async (src) => {
    await expect(renderPost(image({ src }))).rejects.toThrow(PublishRejected);
  });

  /** ⭐ The control: the legitimate host still publishes, in the same run. */
  it('while the media host does publish', async () => {
    const { html } = await renderPost(image());
    expect(html).toContain(DEFAULT_MEDIA_HOST);
  });

  /**
   * ⚠️ The host is PARSED, never matched as a string. `img.yoursite.example.evil.com`
   * contains the host and so does `evil.com/?x=img.yoursite.example` — both are
   * startsWith/includes disasters.
   */
  it('the host check parses rather than string-matches', () => {
    expect(isMediaUrl(`https://${DEFAULT_MEDIA_HOST}/a.png`)).toBe(true);
    expect(isMediaUrl(`https://${DEFAULT_MEDIA_HOST}.evil.com/a.png`)).toBe(false);
    expect(isMediaUrl(`https://evil.com/?x=${DEFAULT_MEDIA_HOST}`)).toBe(false);
    expect(isMediaUrl('not a url at all')).toBe(false);
  });
});

describe('the caption is author text on a public page', () => {
  /**
   * ⛔ The XSS corpus, in a caption. It is the one author-supplied string in an
   * image that a reader sees, and it goes through escaping and then the
   * sanitiser.
   */
  it.each([
    ['<script>alert(1)</script>', 'alert(1)'],
    ['" onerror="alert(1)', 'alert(1)'],
    ["'; DROP TABLE posts; --", 'DROP TABLE'],
    ['<img src=x onerror=alert(1)>', 'alert(1)'],
  ])('%s does not become markup', async (caption, survives) => {
    const { html } = await renderPost(image({ caption }));

    /**
     * ⛔ ASSERT ON THE MARKUP, NOT ON THE CHARACTERS.
     *
     * I first wrote `expect(html).not.toContain('onerror=')`, and it failed on
     * two of these captions — correctly. The string `onerror=` appears in the
     * output because the caption legitimately CONTAINS those characters, as
     * escaped text. Harmless, and indistinguishable from an attribute if you
     * only look for the substring.
     *
     * ⚠️ `toContain` is a substring test, which is the trap this repo already
     * records twice. What matters is whether the <img> element carries the
     * attribute, so that is what is read.
     */
    const imgTags = html.match(/<img\b[^>]*>/g) ?? [];
    expect(imgTags, 'the caption created a second image element').toHaveLength(1);
    expect(imgTags[0]!.toLowerCase()).not.toContain('onerror');
    expect(html).not.toContain('<script');

    /** ⛔ And nothing raw inside the caption itself. */
    const figcaption = html.match(/<figcaption>([\s\S]*?)<\/figcaption>/)?.[1] ?? '';
    expect(figcaption, 'the caption vanished').not.toBe('');
    expect(figcaption).not.toMatch(/<[a-z]/i);

    /**
     * ⭐ And the text is still THERE — escaped, not deleted. A caption that
     * silently vanishes is the <mark> failure again, and "no script tag" is
     * equally true of an empty string.
     *
     * ⚠️ My first version asserted `&lt;` for every case. Two of these captions
     * contain no `<` at all, so it was asserting something that could never be
     * true of them — a test failing for the wrong reason is as useless as one
     * passing for the wrong reason.
     */
    expect(html).toContain(survives);
  });

  it('round-trips a caption with < & and a quote in it', async () => {
    const { html } = await renderPost(image({ caption: 'Tom & Jerry say "<hi>"' }));
    expect(html).toContain('Tom &amp; Jerry');
    expect(html).toContain('&lt;hi&gt;');
    /**
     * ⚠️ NOT `&quot;`. A double quote needs no escaping in text content and the
     * serialiser writes it back as a bare `"` — asserting the entity would be
     * asserting an implementation detail of the escaper rather than the safety
     * property. The `<` is the one that matters and it is escaped.
     */
    expect(html).toContain('say "');
  });

  it('omits the figcaption entirely when there is no caption', async () => {
    const { html } = await renderPost(image({ caption: '' }));
    expect(html).not.toContain('<figcaption>');
    // ⚠️ The control: the image itself is still there.
    expect(html).toContain('<img');
  });
});

describe('the size is a named width, not a pixel count', () => {
  it.each(['full', 'wide', 'inline'])('%s renders its class', async (size) => {
    const { html } = await renderPost(image({ size }));
    expect(html).toContain(`blogimage-${size}`);
  });

  /** ⛔ An arbitrary size would render a class the stylesheet does not know —
   *  which looks exactly like a plain image, and every test would still pass. */
  it('and an unknown size does not publish', async () => {
    await expect(renderPost(image({ size: 'enormous' }))).rejects.toThrow(PublishRejected);
  });
});

/**
 * ⭐ #214. Alignment, and every assertion reads the html a reader gets — which for
 * this file means AFTER the sanitiser. `class` is on ALLOWED_ATTRIBUTES wholesale
 * and nothing filters individual class names, but *nothing filters them* is a claim
 * about the sanitiser's configuration and this project has been wrong about exactly
 * that three times: <mark>, then lang/colspan/display, then the highlight that made
 * words vanish. An allowlist needs a test that the allowed thing SURVIVES.
 */
describe('#214 alignment reaches the reader', () => {
  it.each(['left', 'center', 'right'])('%s renders its class', async (align) => {
    const { html } = await renderPost(image({ align }));
    expect(html).toContain(`blogimage-align-${align}`);
  });

  /**
   * ⛔ THE CONTROL on the three above: they must produce three DIFFERENT outputs.
   * A renderer that hard-coded one class would satisfy whichever of them matched it,
   * and `toContain` would not notice.
   */
  it('⛔ the three are distinct, not one class matching every case', async () => {
    const rendered = await Promise.all(
      ['left', 'center', 'right'].map(async (align) => (await renderPost(image({ align }))).html),
    );
    expect(rendered[0]).not.toContain('blogimage-align-right');
    expect(rendered[2]).not.toContain('blogimage-align-left');
    expect(new Set(rendered).size, 'all three alignments produced identical html').toBe(3);
  });

  /**
   * ⛔ The fixture at the top of this file does NOT set `align`, so this asserts the
   * ProseMirror default arrives — the same property the comment on
   * assertAttributesValid describes, and the reason existing posts do not move.
   */
  it('⛔ an omitted alignment publishes as center, so old posts are unchanged', async () => {
    const { html } = await renderPost(image());
    expect(html).toContain('blogimage-align-center');
    expect(html).toContain('data-align="center"');
  });

  // ⭐ #354. Through the whole pipeline: render, then sanitise.
  it('⛔ a width of its own reaches the reader, instead of the named one', async () => {
    const { html } = await renderPost(image({ size: 'wide', scale: 37 }));
    expect(html).toContain('data-scale="37"');
    expect(html).toContain('class="blogimage blogimage-w37 blogimage-align-center"');
    expect(html).toContain('sizes="(max-width: 14.8rem) 100vw, 14.8rem"');
    // Existing posts have none, and must not change.
    const plain = (await renderPost(image())).html;
    expect(plain).not.toContain('data-scale');
    expect(plain).toContain('class="blogimage blogimage-full blogimage-align-center"');
  });

  it.each([9, 101, 37.5, '37'])('and a width post.css has no rule for does not publish: %j', async (scale) => {
    await expect(renderPost(image({ scale }))).rejects.toThrow(PublishRejected);
  });

  it('and an unknown alignment does not publish', async () => {
    await expect(renderPost(image({ align: 'sideways' }))).rejects.toThrow(PublishRejected);
  });

  /**
   * ⛔ The sanitiser ALONE, handed markup it did not produce. The pipeline test
   * above would keep passing if publish.ts stopped emitting the class; this one
   * fails if the sanitiser ever starts eating it.
   */
  it('⛔ the sanitiser keeps the alignment class on a figure', () => {
    const html =
      '<figure data-type="blogImage" data-align="right"' +
      ' class="blogimage blogimage-inline blogimage-align-right">' +
      `<img src="${SRC}" alt="x"><figcaption>c</figcaption></figure>`;
    const clean = sanitizeHtml(html);

    expect(clean).toContain('blogimage-align-right');
    // ⭐ The control: the element itself has to have survived, or "the class is
    // there" is being read off html the sanitiser deleted.
    expect(clean).toContain('<figure');
    expect(clean).toContain('<figcaption');
  });
});

/**
 * ⛔ THE SANITISER ENFORCES THE HOST ITSELF.
 *
 * `srcset` used to be in `FORBID_ATTR` — correctly, because an author-supplied
 * srcset loads whatever URLs it names. #112 needs it, so the denylist entry was
 * replaced by a hook that checks every candidate against the media host.
 *
 * ⚠️ These test the SANITISER ALONE, not the pipeline. sanitize.ts opens by
 * saying it is belt and braces BEHIND the schema, never instead of it — so it
 * has to hold even when handed html that publish.ts would never have produced.
 *
 * ⛔ I found this gap by disabling the hook and watching every test stay green.
 */
describe('a foreign srcset is stripped by the sanitiser alone', () => {
  const MEDIA = `https://${DEFAULT_MEDIA_HOST}`;

  it('⛔ the control - a legitimate srcset survives sanitising', () => {
    // Without this, "foreign srcsets are removed" is equally true of a rule
    // that removes every srcset — which is what FORBID_ATTR used to do.
    const html = sanitizeHtml(`<img src="${MEDIA}/a.png" srcset="${MEDIA}/a-400.webp 400w">`);
    expect(html).toContain('srcset');
    expect(html).toContain('a-400.webp');
  });

  it.each([
    `${MEDIA_OTHER}/x.png 400w`,
    `${MEDIA_OTHER}/x.png`,
    `https://${DEFAULT_MEDIA_HOST}.evil.com/x.png 400w`,
  ])('removes a srcset whose only candidate is %s', (candidate) => {
    const html = sanitizeHtml(`<img src="${MEDIA}/a.png" srcset="${candidate}">`);
    expect(html).not.toContain('srcset');
    // ⚠️ The image itself stays. Stripping the whole element would be a
    // different bug wearing the same green.
    expect(html).toContain('<img');
    expect(html).toContain(`${MEDIA}/a.png`);
  });

  /** ⛔ ONE foreign candidate poisons the whole attribute — the browser may
   *  well pick that one, so a partially-trusted srcset is no better. */
  it('removes it when only one candidate of several is foreign', () => {
    const html = sanitizeHtml(
      `<img src="${MEDIA}/a.png" srcset="${MEDIA}/a-400.webp 400w, ${MEDIA_OTHER}/x.webp 800w">`,
    );
    expect(html).not.toContain('srcset');
    expect(html).not.toContain('evil.com');
  });

  it('and treats an empty srcset as malformed rather than as all-fine', () => {
    expect(everyCandidateIsMedia('')).toBe(false);
    expect(everyCandidateIsMedia('   ')).toBe(false);
    // ⭐ The other direction, so this is not just "everything is false".
    expect(everyCandidateIsMedia(`${MEDIA}/a-400.webp 400w`)).toBe(true);
  });
});

/**
 * ⭐ A caption is text that lives in an ATTRIBUTE, so `isText` never sees it.
 * Without special handling it appears in the html and is absent from search,
 * the excerpt and the word count — with nothing to notice.
 */
describe('the caption is searchable and the alt text is not', () => {
  it('the caption reaches plainText', async () => {
    const { plainText } = await renderPost(image({ caption: 'wombatsarenocturnal' }));
    expect(plainText).toContain('wombatsarenocturnal');
  });

  /**
   * ⛔ THE OTHER DIRECTION, and it was an untested claim until I broke the rule
   * and watched nothing fail. Alt text describes the picture for someone who
   * cannot see it. Folding it into the body would put it in excerpts and search
   * results as though it were prose I had written.
   */
  it('and the alt text does NOT', async () => {
    const { plainText } = await renderPost(
      image({ alt: 'echidnaslayeggs', caption: 'wombatsarenocturnal' }),
    );
    expect(plainText).toContain('wombatsarenocturnal');
    expect(plainText, 'alt text leaked into the body text').not.toContain('echidnaslayeggs');
  });

  it('and it counts towards the word count, because it is prose', async () => {
    const without = await renderPost(image({ caption: '' }));
    const with_ = await renderPost(image({ caption: 'one two three four five' }));
    expect(with_.wordCount).toBeGreaterThan(without.wordCount);
  });
});
