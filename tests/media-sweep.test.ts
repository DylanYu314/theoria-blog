import { describe, expect, it } from 'vitest';
import {
  keyForUrl,
  keysFor,
  listingIsComplete,
  listingIsUnusable,
  parseListing,
  plan,
  keptKeys,
  referencedKeys,
} from '../src/media/media-sweep';
import { DEFAULT_MEDIA_HOST } from '../src/media/host';
import { VARIANT_WIDTHS } from '../src/media/image-widths';

/**
 * ⭐ Issue #219. Getting images working left objects behind at every attempt that got
 * as far as the PUT — and the failures are the ones that matter, because the browser
 * PUTs straight to R2 and the variant write is a second request, so an upload that died
 * at step three left an original with no variants and nothing referencing it.
 *
 * ⛔ THIS IS A DELETION TOOL and the bytes are not rebuildable from a tag the way
 * GHCR's were. So every assertion below leads with the ACCEPTED case: a sweep that
 * finds everything unreferenced looks exactly like a working one and would empty the
 * bucket.
 */

const KEY = 'posts/2026/09/01M2WWHCSSWEP18J98AG5FXCHM.png';
const SRC = `https://${DEFAULT_MEDIA_HOST}/${KEY}`;

const imageDoc = (src: string) => ({
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Words.' }] },
    { type: 'blogImage', attrs: { src, alt: '', caption: '', size: 'full', align: 'center' } },
  ],
});

function contents(key: string, size: number): string {
  return `<Contents><Key>${key}</Key><Size>${size}</Size></Contents>`;
}

describe('parsing a ListObjectsV2 response', () => {
  it('⛔ the control - a normal listing yields its objects with their sizes', () => {
    const xml =
      '<?xml version="1.0"?><ListBucketResult>' +
      contents(KEY, 314200) +
      contents('posts/2026/09/other.png', 99) +
      '<IsTruncated>false</IsTruncated></ListBucketResult>';

    const listing = parseListing(xml);
    expect(listing.objects).toEqual([
      { key: KEY, size: 314200 },
      { key: 'posts/2026/09/other.png', size: 99 },
    ]);
    expect(listing.nextToken).toBeNull();
    expect(listingIsComplete(listing)).toBe(true);
  });

  /**
   * ⛔ PAGINATION. S3 truncates at 1000 keys, so a sweep that ignored this would
   * compare the reference set against the first page and call everything on page two an
   * orphan — deleting objects it never looked at, and looking completely correct.
   */
  it('⛔ a truncated listing reports its continuation token', () => {
    const xml =
      '<ListBucketResult>' +
      contents(KEY, 1) +
      '<IsTruncated>true</IsTruncated>' +
      '<NextContinuationToken>abc123</NextContinuationToken>' +
      '</ListBucketResult>';

    const listing = parseListing(xml);
    expect(listing.nextToken).toBe('abc123');
    expect(listingIsComplete(listing)).toBe(false);
  });

  /**
   * ⛔ THIS TEST WAS WRONG, AND SO WAS THE CODE IT PASSED AGAINST.
   *
   * `Listing` originally carried only `nextToken`, null when complete — so "truncated
   * with no token" and "that was everything" were the same value. The comment on the
   * field warned about precisely that risk, the code did it anyway, and the first
   * version of this test asserted `listingIsComplete === true` under a name that said
   * the opposite. Three layers agreeing on a mistake, and the name was the tell.
   *
   * ⚠️ A partial listing is the one failure in this tool that deletes the wrong thing
   * while looking entirely successful, so the state is representable now and the caller
   * refuses.
   */
  it('⛔ truncated with no token is UNUSABLE, not complete', () => {
    const xml = `<ListBucketResult>${contents(KEY, 1)}<IsTruncated>true</IsTruncated></ListBucketResult>`;
    const listing = parseListing(xml);

    expect(listing.truncated).toBe(true);
    expect(listing.nextToken).toBeNull();
    expect(listingIsComplete(listing), 'a partial listing read as the whole bucket').toBe(false);
    expect(listingIsUnusable(listing)).toBe(true);
  });

  /** ⭐ Both directions: a complete listing is not unusable. */
  it('⛔ a complete listing is usable', () => {
    const xml = `<ListBucketResult>${contents(KEY, 1)}<IsTruncated>false</IsTruncated></ListBucketResult>`;
    const listing = parseListing(xml);
    expect(listingIsComplete(listing)).toBe(true);
    expect(listingIsUnusable(listing)).toBe(false);
  });

  /** ⭐ The parser's control: junk yields nothing rather than a confident empty answer. */
  it('⛔ an error body parses to no objects, not to an empty bucket', () => {
    const listing = parseListing('<Error><Code>AccessDenied</Code></Error>');
    expect(listing.objects).toEqual([]);
    // ⚠️ Which is why the CLI must treat a non-200 as fatal rather than as "nothing
    // here" - an empty listing and a refused listing look identical at this level.
  });

  /**
   * ⛔ Key and Size are read as a PAIR. A block missing its size must not shift every
   * later size onto the wrong key, which is what two independent scans zipped by index
   * would do.
   */
  it('⛔ a block with no size does not shift the others', () => {
    const xml =
      '<ListBucketResult>' +
      '<Contents><Key>a.png</Key></Contents>' +
      contents('b.png', 500) +
      '</ListBucketResult>';

    expect(parseListing(xml).objects).toEqual([
      { key: 'a.png', size: 0 },
      { key: 'b.png', size: 500 },
    ]);
  });

  it('decodes an escaped key', () => {
    const xml = `<ListBucketResult>${contents('posts/a&amp;b.png', 1)}</ListBucketResult>`;
    expect(parseListing(xml).objects[0]!.key).toBe('posts/a&b.png');
  });
});

describe('which keys a document refers to', () => {
  it('⛔ the original AND every variant a reader could be served', () => {
    const keys = referencedKeys([imageDoc(SRC)]);

    expect(keys.has(KEY), 'the original is not referenced').toBe(true);
    for (const width of VARIANT_WIDTHS) {
      const variant = KEY.replace(/\.png$/, `-${width}.webp`);
      expect(keys.has(variant), `variant ${width} is not referenced`).toBe(true);
    }
    expect(keys.size).toBe(VARIANT_WIDTHS.length + 1);
  });

  /**
   * ⛔ THE ONE THAT MATTERS FOR A DRAFT. This function takes documents whatever their
   * status, and the caller must hand it every post — but the function itself has to
   * find an image nested anywhere, because a draft in progress is exactly the messy
   * shape that breaks a shallow walk.
   */
  it('⛔ finds an image nested deep inside a document', () => {
    const nested = {
      type: 'doc',
      content: [
        {
          type: 'callout',
          attrs: { kind: 'note' },
          content: [
            {
              type: 'blockquote',
              content: [{ type: 'blogImage', attrs: { src: SRC } }],
            },
          ],
        },
      ],
    };
    expect(referencedKeys([nested]).has(KEY)).toBe(true);
  });

  /** Several documents, and the same image in two of them, counts once. */
  it('deduplicates across documents', () => {
    const keys = referencedKeys([imageDoc(SRC), imageDoc(SRC)]);
    expect(keys.size).toBe(VARIANT_WIDTHS.length + 1);
  });

  /**
   * ⚠️ A foreign host is not ours to sweep and must not crash the walk. isMediaUrl
   * parses rather than string-matches, and the dangerous direction HERE is the opposite
   * of publish's: a url this failed to recognise is an object the sweep calls an orphan.
   */
  it('⛔ ignores a foreign src, and a crafted one', () => {
    expect(keyForUrl('https://evil.com/x.png')).toBeNull();
    expect(keyForUrl('not a url at all')).toBeNull();

    /**
     * ⛔ THE CRAFTED URL NEEDS A NON-EMPTY PATH, and my first fixture did not have one.
     *
     * I wrote `https://evil.com/?x=img.yoursite.example` and then replaced `isMediaUrl` with a
     * plain `includes()` to watch the test fail. It passed — because that url's pathname
     * is `/`, which strips to the empty string and hits the `|| null` on the way out.
     * The assertion was true and had nothing to do with the host check.
     *
     * ⚠️ With a real path the substring version returns `x.png` and the break goes red,
     * which is the whole point: each fixture must fail only the rule it is testing.
     */
    expect(keyForUrl(`https://evil.com/x.png?host=${DEFAULT_MEDIA_HOST}`)).toBeNull();
    expect(keyForUrl(`https://${DEFAULT_MEDIA_HOST}.evil.com/x.png`)).toBeNull();

    // ⭐ Both directions, or "everything is foreign" would pass.
    expect(keyForUrl(SRC)).toBe(KEY);
  });

  it('a document with no images refers to nothing', () => {
    const plain = { type: 'doc', content: [{ type: 'paragraph', content: [] }] };
    expect(referencedKeys([plain]).size).toBe(0);
  });
});

describe('the plan', () => {
  const referenced = new Set(keysFor(KEY));

  it('⛔ the control - a referenced object is KEPT, and an orphan is listed', () => {
    const objects = [
      { key: KEY, size: 314200 },
      { key: 'posts/2026/09/orphan.png', size: 1000 },
    ];
    const result = plan(objects, referenced);

    // ⭐ The accepted case first. A sweep that keeps nothing looks like a working one.
    expect(result.kept.map((o) => o.key)).toEqual([KEY]);
    expect(result.orphans.map((o) => o.key)).toEqual(['posts/2026/09/orphan.png']);
    expect(result.orphanBytes).toBe(1000);
    expect(result.keptBytes).toBe(314200);
  });

  /** ⛔ A variant is kept by the ORIGINAL's reference, never by its own. */
  it('⛔ keeps the variants of a referenced original', () => {
    const objects = VARIANT_WIDTHS.map((width) => ({
      key: KEY.replace(/\.png$/, `-${width}.webp`),
      size: 10,
    }));
    const result = plan(objects, referenced);
    expect(result.orphans, 'a variant was scheduled for deletion').toEqual([]);
    expect(result.kept).toHaveLength(VARIANT_WIDTHS.length);
  });

  /**
   * ⛔ An empty reference set means EVERYTHING is an orphan, which is the catastrophic
   * case. The function is right to say so — and this test exists so the CLI's refusal to
   * act on an empty set is a deliberate decision made somewhere, not an accident.
   */
  it('⛔ an empty reference set condemns the whole bucket', () => {
    const objects = [{ key: KEY, size: 1 }];
    expect(plan(objects, new Set()).orphans).toHaveLength(1);
  });
});

describe('social cards are kept by their row, not by a document (#118)', () => {
  const CARD = 'https://img.yoursite.example/og/01POST-aaaaaaaaaaaaaaaa.png';
  const OLD_CARD_KEY = 'og/01POST-bbbbbbbbbbbbbbbb.png';

  /**
   * ⛔ THE ONE THAT WOULD HAVE DELETED EVERY CARD. No document mentions a card, so
   * referencedKeys alone plans it as an orphan; the row's url is what keeps it.
   */
  it('the current card is kept, and the one a new title replaced is an orphan', () => {
    const objects = [
      { key: 'og/01POST-aaaaaaaaaaaaaaaa.png', size: 40_000 },
      { key: OLD_CARD_KEY, size: 40_000 },
    ];
    const result = plan(objects, keptKeys([], [CARD]));
    expect(result.kept.map((o) => o.key)).toEqual(['og/01POST-aaaaaaaaaaaaaaaa.png']);
    expect(result.orphans.map((o) => o.key)).toEqual([OLD_CARD_KEY]);
  });

  /** The control: documents alone really do plan the card for deletion. */
  it('control: from the documents alone, the card IS an orphan', () => {
    const result = plan([{ key: 'og/01POST-aaaaaaaaaaaaaaaa.png', size: 1 }], referencedKeys([]));
    expect(result.orphans).toHaveLength(1);
  });

  it('keeps the documents\' images too — one set, not a replacement', () => {
    const keys = keptKeys([imageDoc(SRC)], [CARD, null]);
    expect(keys.has(KEY)).toBe(true);
    expect(keys.has('og/01POST-aaaaaaaaaaaaaaaa.png')).toBe(true);
  });

  it('a url on some other host keeps nothing', () => {
    expect(keptKeys([], ['https://evil.example/og/01POST-aaaaaaaaaaaaaaaa.png']).size).toBe(0);
  });
});

describe('link-embed thumbnails are kept by their row too (#245)', () => {
  it('a thumbnail named by a link_embeds row is kept; one nothing names is an orphan', () => {
    const objects = [
      { key: 'embeds/aaaa-111111111111.webp', size: 9_000 },
      { key: 'embeds/bbbb-222222222222.webp', size: 9_000 },
    ];
    const result = plan(objects, keptKeys([], ['https://img.yoursite.example/embeds/aaaa-111111111111.webp']));
    expect(result.kept.map((o) => o.key)).toEqual(['embeds/aaaa-111111111111.webp']);
    expect(result.orphans.map((o) => o.key)).toEqual(['embeds/bbbb-222222222222.webp']);
  });
});
