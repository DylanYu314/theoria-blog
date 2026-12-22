import { VARIANT_FORMAT, VARIANT_WIDTHS, variantKey } from './image-widths';
import { isMediaUrl } from './host';

/**
 * ⭐ #219. Which objects in the media bucket no post refers to any more.
 *
 * ⛔ THIS IS A DELETION TOOL, so it is shaped like ghcr-retention.sh: dry run by
 * default, protect by REFERENCE rather than by name, and report what it would do. The
 * GHCR script's header explains why "delete all untagged versions" would have destroyed
 * every image there; the equivalent mistake here is "delete anything that looks like a
 * test upload", and the ULID keys make every object look alike.
 *
 * ⭐ THE VARIANTS ARE DERIVED, NOT PARSED. `variantSrcset()` builds a reader's srcset
 * from the original's url and never stores it, precisely so the two cannot disagree —
 * so this derives the same four keys by the same rule. Reading `srcset` out of stored
 * HTML would be a second opinion about the same fact, and the day they differ the sweep
 * deletes something a page still points at.
 *
 * ⚠️ And the reference set must come from EVERY post, not the published ones. A draft I
 * come back to next month still needs its picture, and /api/health's `posts` counts
 * published only — so a sweep built on that number would delete every draft's images
 * and look completely correct doing it.
 */

export interface BucketObject {
  key: string;
  size: number;
}

export interface Listing {
  objects: BucketObject[];
  /**
   * ⛔ SEPARATE from nextToken, and that separation is the whole point.
   *
   * My first version returned only `nextToken`, null when complete — which made
   * "truncated with no token" indistinguishable from "that was everything". The comment
   * warned about exactly that and the code did it anyway, and the test I wrote then
   * asserted the wrong behaviour as if it were right. Three layers agreeing on a
   * mistake.
   *
   * With both fields, a malformed response is representable and the caller can refuse.
   */
  truncated: boolean;
  /** The token to continue with. Null when there is none — complete OR malformed. */
  nextToken: string | null;
}

/**
 * Parse an S3 ListObjectsV2 response.
 *
 * ⚠️ By regex, and deliberately: this runs on the droplet, where there is no repo, no
 * tsx and nothing installed — the same constraint that keeps `jq` out of
 * ghcr-retention.sh. ⛔ Which makes the parser the fixture I typed, so it is tested
 * against pagination and against junk, not only against a response I invented that
 * works.
 */
export function parseListing(xml: string): Listing {
  const objects: BucketObject[] = [];

  /**
   * ⛔ Key and Size are read as a PAIR out of each <Contents> block, not as two
   * independent scans. Two separate lists zipped by index would silently pair the wrong
   * size with the wrong key the moment one element is missing.
   */
  for (const block of xml.split('<Contents>').slice(1)) {
    const key = block.match(/<Key>([^<]*)<\/Key>/)?.[1];
    if (key === undefined || key === '') continue;
    const size = Number(block.match(/<Size>(\d+)<\/Size>/)?.[1] ?? 0);
    objects.push({ key: decodeXmlEntities(key), size });
  }

  const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml);
  const token = xml.match(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/)?.[1];

  return {
    objects,
    truncated,
    nextToken: token ? decodeXmlEntities(token) : null,
  };
}

/** S3 escapes these in keys; a key with an ampersand in it is otherwise wrong. */
function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/** ⚠️ Truncated responses are not an error — they are the normal case past 1000 keys. */
export function listingIsComplete(listing: Listing): boolean {
  return !listing.truncated;
}

/**
 * ⛔ Truncated and no token to continue with. The caller MUST refuse to sweep on this:
 * it has seen part of the bucket and has no way to see the rest, so every object it has
 * not looked at would be judged against a reference set it was never compared with.
 *
 * ⚠️ A partial listing is the one failure here that deletes the wrong thing while
 * looking entirely successful.
 */
export function listingIsUnusable(listing: Listing): boolean {
  return listing.truncated && listing.nextToken === null;
}

/**
 * The object key an image url points at, or null when it is not one of ours.
 *
 * ⛔ Through `isMediaUrl`, which parses rather than string-matches — its own comment
 * records `https://evil.com/?x=img.yoursite.example` as the case a `startsWith` check lets
 * through. Here the consequence of getting it wrong is the opposite direction and just
 * as bad: a url this fails to recognise is an object the sweep decides is unreferenced.
 */
export function keyForUrl(src: string): string | null {
  if (!isMediaUrl(src)) return null;
  try {
    return new URL(src).pathname.replace(/^\/+/, '') || null;
  } catch {
    return null;
  }
}

/** The original's key plus every variant a reader could be served. */
export function keysFor(originalKey: string): string[] {
  return [
    originalKey,
    ...VARIANT_WIDTHS.map((width) => variantKey(originalKey, `-${width}.${VARIANT_FORMAT}`)),
  ];
}

/**
 * Every media key referred to by these documents, originals and variants.
 *
 * ⚠️ Takes PARSED documents, from every post whatever its status. It walks for
 * `blogImage` nodes rather than assuming a shape, because a document is arbitrarily
 * nested and an image can be anywhere in it.
 */
export function referencedKeys(documents: readonly unknown[]): Set<string> {
  const keys = new Set<string>();

  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    if (node === null || typeof node !== 'object') return;

    const record = node as { type?: unknown; attrs?: unknown; content?: unknown };
    if (record.type === 'blogImage' && record.attrs !== null && typeof record.attrs === 'object') {
      const src = (record.attrs as { src?: unknown }).src;
      if (typeof src === 'string') {
        const key = keyForUrl(src);
        if (key !== null) for (const derived of keysFor(key)) keys.add(derived);
      }
    }

    if (record.content !== undefined) walk(record.content);
  };

  for (const document of documents) walk(document);
  return keys;
}

/**
 * ⭐ #118. EVERYTHING the sweep must keep: the images the documents refer to, and the
 * social card each post's row names.
 *
 * ⛔ A card is referenced by `posts.og_image_url` — a translation's by its own row (#349) — never by a document — so a sweep
 * reading documents alone plans every card as an orphan, and with `--delete` removes
 * every link preview on the site with nothing to say so until someone shares a link.
 * One function for both, so a caller cannot build half the set.
 *
 * ⚠️ Only the CURRENT card is named on a row. A card replaced by a new title is a
 * real orphan, and planning it as one is right.
 *
 * ⭐ #245. Link-embed thumbnails are the same kind of reference — named by a row in
 * `link_embeds`, never by a document — so they come in through the same list.
 */
export function keptKeys(documents: readonly unknown[], rowUrls: readonly (string | null)[]): Set<string> {
  const keys = referencedKeys(documents);
  for (const url of rowUrls) {
    const key = url ? keyForUrl(url) : null;
    if (key) keys.add(key);
  }
  return keys;
}

export interface SweepPlan {
  orphans: BucketObject[];
  kept: BucketObject[];
  orphanBytes: number;
  keptBytes: number;
}

export function plan(objects: readonly BucketObject[], referenced: ReadonlySet<string>): SweepPlan {
  const orphans = objects.filter((object) => !referenced.has(object.key));
  const kept = objects.filter((object) => referenced.has(object.key));
  const bytes = (list: readonly BucketObject[]) => list.reduce((sum, o) => sum + o.size, 0);

  return {
    orphans,
    kept,
    orphanBytes: bytes(orphans),
    keptBytes: bytes(kept),
  };
}
