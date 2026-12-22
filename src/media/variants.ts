import sharp from 'sharp';
import type { Sharp } from 'sharp';
import { cutHiddenData } from './hidden-data';
import { encode as encodeBlurhash } from 'blurhash';
import { MAX_INPUT_PIXELS, VARIANT_FORMAT, VARIANT_WIDTHS, writtenWidths } from './image-widths';

/**
 * ⭐ Re-exported so existing callers are unchanged — but the DECLARATIONS live
 * in image-widths.ts, which imports no sharp. Anything in the editor must import
 * from there directly: importing from this file drags libvips into the browser.
 */
export { MAX_INPUT_PIXELS, VARIANT_FORMAT, VARIANT_WIDTHS, variantKey, variantSrcset, writtenWidths } from './image-widths';

/**
 * Image variants and a blurhash placeholder (#111).
 *
 * ⛔ THE MEMORY CEILING IS THE POINT. Part 10 lists "sharp and satori are memory
 * spikes" as a thing flagged up front, and the container has 384 MB on a box
 * MiO shares. Rule 2 of the whole project is that nothing disturbs MiO, so an
 * OOM here is not a blog outage — it is a broken promise.
 */

/**
 * ⛔ Set ONCE, at module load, before any pipeline exists.
 *
 * - `cache(false)`  sharp keeps decoded images and operation results in memory
 *   between calls. On a long-lived server that is a cache with no ceiling I set.
 * - `concurrency(1)` libvips otherwise starts a thread per core and each one
 *   carries its own working buffers. The box has 1 vCPU; the default is not 1.
 *
 * ⚠️ §2.4 names both. `images: { unoptimized: true }` in next.config.ts is the
 * third leg — we make our own variants, so Next's optimiser never touches a
 * request.
 */
sharp.cache(false);
sharp.concurrency(1);

/** ⭐ Read BACK from sharp, never from a constant. See the test. */
export function sharpSettings(): { concurrency: number; cacheMemory: number } {
  return { concurrency: sharp.concurrency(), cacheMemory: sharp.cache().memory.max };
}



/**
 * ⛔ THE CAP THAT ACTUALLY BOUNDS MEMORY, and it is not the upload size cap.
 *
 * #110 refuses anything over 10 MB, and I assumed that bounded what sharp would
 * have to hold. It does not, and the gap is enormous. Measured 2026-09-18:
 *
 *   3000x2000   6 MP  → jpeg 0.06 MB   raw decode ≈  23 MB
 *   6000x4000  24 MP  → jpeg 0.19 MB   raw decode ≈  92 MB
 *   8000x6000  48 MP  → jpeg 0.36 MB   raw decode ≈ 183 MB
 *
 * A well-compressed 48-megapixel image sails under a 10 MB cap and decodes to
 * more than half the container's entire 384 MB. The file size says nothing about
 * the memory; the PIXEL COUNT does.
 *
 * ⚠️ sharp's own `limitInputPixels` default is about 268 MP — a sensible guard
 * against a decompression bomb on a normal server, and no guard at all here.
 *
 * ⭐ 24 MP covers any camera I am likely to point at this blog, and it is the
 * number the container check measures against.
 */


/** The blurhash raster. ⛔ Tiny on purpose: the encoder is O(pixels × components). */
export const BLURHASH_SIZE = 32;
export const BLURHASH_COMPONENTS = { x: 4, y: 3 } as const;

export class VariantsRejected extends Error {
  constructor(
    readonly reason: 'unreadable' | 'too-small' | 'too-many-pixels' | 'no-variants' | 'hidden-data',
    message: string,
  ) {
    super(message);
    this.name = 'VariantsRejected';
  }
}

export interface Variant {
  width: number;
  height: number;
  bytes: Buffer;
  /** `<base>-800.webp` — derived, so the key set is a function of the original. */
  suffix: string;
}

export interface ProcessedImage {
  width: number;
  height: number;
  blurhash: string;
  variants: Variant[];
}

/**
 * ⛔ The smallest width worth making. Below this the original is already smaller
 * than every variant, and a "variant" that is a copy of the source is how a
 * pipeline passes a "four files exist" check while doing nothing.
 */
export const MIN_SOURCE_WIDTH = VARIANT_WIDTHS[0];

/**
 * ⛔ #408. The original with nothing hidden in it, or null when there is nothing to take
 * out. A phone writes the GPS position into every photo, and the original is at a public
 * address.
 *
 * ⛔ It is NOT turned the right way up. A phone stores an upright photo lying down with a
 * note saying which way to turn it, and turning needs the whole picture in memory: at 24 MP
 * the container reached its 384 MB. A JPEG keeps the note, alone, and browsers obey it.
 * processImage turns the small copies instead.
 */
export async function cleanOriginal(original: Buffer): Promise<Buffer | null> {
  const metadata = await sharp(original).metadata().catch(() => null); // unreadable: processImage says so
  if (!metadata) return null;
  const orientation = metadata.orientation ?? 1;
  const hidden = metadata.exif ?? metadata.xmp ?? metadata.iptc;
  if (hidden && (metadata.format === 'heif' || (orientation > 1 && metadata.format !== 'jpeg'))) {
    throw new VariantsRejected('hidden-data', 'this picture may carry where it was taken, and I can only take that out of a JPEG. Save it as one first');
  }
  return cutHiddenData(original, metadata.format, orientation);
}

/** ⛔ #408. The right way up, AFTER shrinking: turning the original filled the container. */
async function turned(small: Sharp, orientation: number): Promise<Sharp> {
  if (orientation === 1) return small;
  return sharp(await small.withExif({ IFD0: { Orientation: String(orientation) } }).png({ compressionLevel: 1 }).toBuffer()).autoOrient();
}

export async function processImage(original: Buffer): Promise<ProcessedImage> {
  let metadata;
  try {
    /**
     * ⛔ NO limitInputPixels here, deliberately. `metadata()` reads the header
     * and does not decode, so it is cheap on any size — and with the limit set
     * it THROWS on a large image, which my catch below turns into 'unreadable'.
     * A perfectly readable picture that is merely enormous would then be
     * reported as a broken file, which is the exact misdiagnosis the explicit
     * pixel check exists to avoid. Found by watching that check fail.
     */
    metadata = await sharp(original).metadata();
  } catch (error) {
    // ⛔ Loudly. A post pointing at variants that were never written is a
    // failure a READER finds; this one is found at publish.
    throw new VariantsRejected('unreadable', `sharp could not read the image: ${String(error)}`);
  }

  // ⛔ #408. As it is SEEN, which is not always how it is stored.
  const width = metadata.autoOrient?.width ?? 0;
  const height = metadata.autoOrient?.height ?? 0;
  const orientation = metadata.orientation ?? 1;
  const lyingDown = orientation >= 5;
  if (width === 0 || height === 0) {
    throw new VariantsRejected('unreadable', 'the image has no dimensions');
  }
  /**
   * ⛔ Checked BEFORE any pipeline runs. `limitInputPixels` makes sharp throw,
   * which would arrive as 'unreadable' — a misleading reason for a picture that
   * is perfectly readable and merely enormous.
   */
  if (width * height > MAX_INPUT_PIXELS) {
    throw new VariantsRejected(
      'too-many-pixels',
      `${width}x${height} is ${(width * height / 1e6).toFixed(1)} MP, over the ${MAX_INPUT_PIXELS / 1e6} MP limit`,
    );
  }
  if (width < MIN_SOURCE_WIDTH) {
    throw new VariantsRejected(
      'too-small',
      `${width}px wide is below the ${MIN_SOURCE_WIDTH}px smallest variant`,
    );
  }

  const variants: Variant[] = [];
  // ⚠️ Never upscale. A wider "variant" is more bytes for a blurrier picture.
  // ⛔ #334: the srcset reads the same rule, so it lists only what this writes.
  for (const target of writtenWidths(width)) {
    const shrunk = sharp(original, { limitInputPixels: MAX_INPUT_PIXELS }).resize({
      [lyingDown ? 'height' : 'width']: target,
      withoutEnlargement: true,
    });
    const { data, info } = await (await turned(shrunk, orientation))
      .toFormat(VARIANT_FORMAT, { quality: 82 })
      .toBuffer({ resolveWithObject: true });
    variants.push({
      width: info.width,
      height: info.height,
      bytes: data,
      suffix: `-${target}.${VARIANT_FORMAT}`,
    });
  }

  if (variants.length === 0) {
    throw new VariantsRejected('no-variants', 'no variant width was smaller than the source');
  }

  return { width, height, blurhash: await blurhashOf(variants[0]!.bytes), variants };
}

/**
 * ⚠️ `ensureAlpha()` is not decoration. The encoder wants exactly 4 channels and
 * a PNG or JPEG without alpha decodes to 3.
 *
 * ⛔ I wrote here that dropping it gives "a silently wrong hash, colours shifted
 * because every pixel is read one byte out of step". That is false, and I found
 * out by removing the line to watch a test fail: blurhash validates the array
 * length against width × height × 4 and THROWS
 * `Width and height must match the pixels array`. It is loud, not silent.
 *
 * ⚠️ Which means the colour assertions in the test are not what guards this —
 * they fail because the call throws, not because they detected a shift. They
 * earn their place against a different failure: a hash that is a valid string
 * and the wrong picture.
 */
export async function blurhashOf(original: Buffer): Promise<string> {
  const { data, info } = await sharp(original, { limitInputPixels: MAX_INPUT_PIXELS })
    .resize(BLURHASH_SIZE, BLURHASH_SIZE, { fit: 'inside' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  return encodeBlurhash(
    new Uint8ClampedArray(data),
    info.width,
    info.height,
    BLURHASH_COMPONENTS.x,
    BLURHASH_COMPONENTS.y,
  );
}
