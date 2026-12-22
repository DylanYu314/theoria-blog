import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { decode as decodeBlurhash, isBlurhashValid } from 'blurhash';
import {
  BLURHASH_SIZE,
  MAX_INPUT_PIXELS,
  MIN_SOURCE_WIDTH,
  VARIANT_FORMAT,
  VARIANT_WIDTHS,
  VariantsRejected,
  blurhashOf,
  processImage,
  sharpSettings,
  variantKey,
} from '../src/media/variants';
import { renderPost } from '../src/render/publish';
import { DEFAULT_MEDIA_HOST } from '../src/media/host';

/**
 * ⭐ Issue #111. Variants and a placeholder, on a 384 MB container that shares a
 * box with MiO — so the memory settings are as much the deliverable as the
 * pictures are.
 */

/** A real image, generated rather than fixtured, so the size is under test control. */
async function image(width: number, height = width, colour = { r: 200, g: 60, b: 40 }) {
  return sharp({
    create: { width, height, channels: 3, background: colour },
  })
    .png()
    .toBuffer();
}

describe('⛔ the memory settings, read back from sharp', () => {
  /**
   * ⛔ Read from `sharp.concurrency()` and `sharp.cache()`, NOT from the calls I
   * made. The issue is explicit: assert it where it is USED, not where it is
   * declared. Comparing my own constant to itself is true whatever sharp does.
   */
  it('concurrency is 1', () => {
    expect(sharpSettings().concurrency).toBe(1);
  });

  it('the cache is off', () => {
    expect(sharpSettings().cacheMemory).toBe(0);
  });

  /**
   * ⭐ THE CONTROL, and it found that the two settings are NOT the same kind of
   * thing. Measured on sharp 0.35.4:
   *
   *   cache        default 50 MB → ours 0 MB     ⭐ genuinely changes behaviour
   *   concurrency  default 1     → ours 1        ⚠️ a PIN, not a change
   *
   * ⚠️ I wrote this control believing both were load-bearing, and asserted the
   * libvips default was above 1. It failed: sharp already defaults concurrency
   * to 1, on a 16-core machine. `sharp.concurrency(0)` does not restore the
   * default either — after setting 4, a 0 leaves it at 4 — so my original probe
   * could not have told me what the default was anyway.
   */
  it('the cache setting really does change something', () => {
    const ours = sharp.cache().memory.max;
    sharp.cache(true); // back to sharp's default
    const theirs = sharp.cache().memory.max;
    sharp.cache(false); // ⚠️ restore before anything else runs
    expect(sharp.cache().memory.max).toBe(ours);

    expect(ours).toBe(0);
    expect(theirs, 'sharp now defaults the cache off, so this line is a pin too').toBeGreaterThan(0);
  });

  /**
   * ⚠️ Concurrency is asserted, but NOT claimed to be load-bearing on this
   * version. Its job is to notice if the effective number ever stops being 1 —
   * whether because sharp changes its default or because someone removes our
   * line. On a bigger machine with a future sharp, that is the difference
   * between one set of working buffers and sixteen.
   */
  it('and concurrency stays 1 whoever set it', () => {
    expect(sharp.concurrency()).toBe(1);
  });
});

describe('the variants actually differ', () => {
  /**
   * ⚠️ The failure the issue names: "a pipeline that emits the original four
   * times passes every four-files-exist check". So the assertion is on the
   * WIDTHS and the BYTES, not the count.
   */
  it('each one is its own width, and no two are the same bytes', async () => {
    const processed = await processImage(await image(2000, 1500));

    expect(processed.variants.map((v) => v.width)).toEqual([...VARIANT_WIDTHS]);

    const digests = new Set(processed.variants.map((v) => v.bytes.toString('base64').slice(0, 64)));
    expect(digests.size, 'two variants have identical bytes').toBe(processed.variants.length);
  });

  it('keeps the aspect ratio', async () => {
    const processed = await processImage(await image(2000, 1000));
    for (const variant of processed.variants) {
      expect(variant.height).toBe(Math.round(variant.width / 2));
    }
  });

  it('and they are smaller than the source, not bigger', async () => {
    const source = await image(2000, 1500);
    const processed = await processImage(source);
    for (const variant of processed.variants) {
      expect(variant.bytes.byteLength).toBeLessThan(source.byteLength);
    }
  });

  it('is the format we chose, not whatever came in', async () => {
    const processed = await processImage(await image(2000));
    for (const variant of processed.variants) {
      const meta = await sharp(variant.bytes).metadata();
      expect(meta.format).toBe(VARIANT_FORMAT);
    }
  });

  /** ⛔ Never upscale. A wider "variant" is more bytes for a blurrier picture. */
  it('skips widths at or above the source', async () => {
    const processed = await processImage(await image(900, 600));
    expect(processed.variants.map((v) => v.width)).toEqual([400, 800]);
  });
});

describe('the blurhash is a placeholder, not a string', () => {
  it('is valid', async () => {
    const hash = await blurhashOf(await image(1200));
    expect(isBlurhashValid(hash).result).toBe(true);
  });

  /**
   * ⛔ "It produced a string" is not a placeholder. This decodes the hash back
   * to pixels and checks the average colour is close to the source — the thing
   * a reader actually sees before the image arrives.
   *
   * ⚠️ What it does NOT guard is the missing-alpha case. I assumed dropping
   * `ensureAlpha()` would shift the colours here; it does not — blurhash
   * validates the array length and throws. These catch the other failure: a
   * hash that is a perfectly valid string of the wrong picture.
   */
  it.each([
    ['red', { r: 200, g: 60, b: 40 }],
    ['green', { r: 40, g: 180, b: 70 }],
    ['blue', { r: 30, g: 60, b: 200 }],
  ])('decodes to roughly the %s of the source', async (_name, colour) => {
    const hash = await blurhashOf(await image(1200, 1200, colour));
    const pixels = decodeBlurhash(hash, 8, 8);

    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      r += pixels[i]!;
      g += pixels[i + 1]!;
      b += pixels[i + 2]!;
    }
    const count = pixels.length / 4;
    const average = { r: r / count, g: g / count, b: b / count };

    for (const channel of ['r', 'g', 'b'] as const) {
      expect(
        Math.abs(average[channel] - colour[channel]),
        `${channel}: placeholder ${average[channel].toFixed(0)} vs source ${colour[channel]}`,
      ).toBeLessThan(32);
    }
  });

  /**
   * ⭐ THE CONTROL for the three above. If the comparison were loose enough to
   * pass for anything, a red source would "match" a blue expectation. It must
   * not.
   */
  it('and a red source does NOT decode to roughly blue', async () => {
    const hash = await blurhashOf(await image(1200, 1200, { r: 200, g: 60, b: 40 }));
    const pixels = decodeBlurhash(hash, 8, 8);
    let b = 0;
    for (let i = 2; i < pixels.length; i += 4) b += pixels[i]!;
    expect(Math.abs(b / (pixels.length / 4) - 200)).toBeGreaterThan(32);
  });

  it('rasters small, because the encoder is O(pixels × components)', () => {
    expect(BLURHASH_SIZE).toBeLessThanOrEqual(64);
  });
});

describe('⚠️ the failures I expect, and they must be loud', () => {
  it('an image sharp cannot read is rejected, not half-processed', async () => {
    await expect(processImage(Buffer.from('this is not an image'))).rejects.toThrow(
      VariantsRejected,
    );
  });

  /** ⛔ Below the smallest variant there is nothing to make. Silence here means
   *  a post pointing at variants that were never written. */
  it('an image smaller than the smallest variant is rejected', async () => {
    await expect(processImage(await image(MIN_SOURCE_WIDTH - 1))).rejects.toThrow(VariantsRejected);
  });

  it('and names which failure it was', async () => {
    await processImage(Buffer.from('nope')).catch((error: VariantsRejected) => {
      expect(error.reason).toBe('unreadable');
    });
    await processImage(await image(100)).catch((error: VariantsRejected) => {
      expect(error.reason).toBe('too-small');
    });
  });

  /** ⚠️ The boundary is allowed, or the rule is off by one. */
  it('exactly the smallest variant width is fine', async () => {
    const processed = await processImage(await image(MIN_SOURCE_WIDTH));
    expect(processed.variants.map((v) => v.width)).toEqual([MIN_SOURCE_WIDTH]);
  });
});

describe('variant keys', () => {
  it('derive from the original, so the set is a function of the key', () => {
    expect(variantKey('posts/2026/09/01ABC.png', '-800.webp')).toBe(
      'posts/2026/09/01ABC-800.webp',
    );
  });

  it('replace the extension rather than appending to it', () => {
    expect(variantKey('a/b.jpeg', '-400.webp')).toBe('a/b-400.webp');
    expect(variantKey('a/b.jpeg', '-400.webp')).not.toContain('.jpeg');
  });

  /** ⚠️ A dot in a directory name must not be mistaken for the extension. */
  it('only touches the final extension', () => {
    expect(variantKey('a.b/c.png', '-400.webp')).toBe('a.b/c-400.webp');
  });
});

/**
 * ⛔ THE CAP THAT ACTUALLY BOUNDS MEMORY.
 *
 * #110 refuses uploads over 10 MB and I assumed that bounded what sharp would
 * hold. It does not. Measured:
 *
 *   6000x4000  24 MP → jpeg 0.19 MB, raw decode ≈  92 MB
 *   8000x6000  48 MP → jpeg 0.36 MB, raw decode ≈ 183 MB
 *
 * A well-compressed 48-megapixel image sails under the size cap and decodes to
 * more than half the container's 384 MB. File size says nothing about memory.
 */
describe('the pixel cap, which the size cap does not give us', () => {
  it('⛔ the control - a huge image really does fit under the upload size cap', async () => {
    // Without this, "we reject big images" could be true of images that could
    // never have been uploaded anyway, and the cap would be decoration.
    const huge = await sharp({
      create: { width: 7000, height: 5000, channels: 3, background: { r: 10, g: 120, b: 200 } },
    })
      .jpeg({ quality: 80 })
      .toBuffer();

    expect(7000 * 5000).toBeGreaterThan(MAX_INPUT_PIXELS);
    expect(huge.byteLength, 'this image would be refused by #110 anyway').toBeLessThan(
      10 * 1024 * 1024,
    );
  });

  it('rejects it, by pixels, with the reason named', async () => {
    const huge = await sharp({
      create: { width: 7000, height: 5000, channels: 3, background: { r: 10, g: 120, b: 200 } },
    })
      .jpeg({ quality: 80 })
      .toBuffer();

    await expect(processImage(huge)).rejects.toThrow(VariantsRejected);
    await processImage(huge).catch((error: VariantsRejected) => {
      // ⚠️ 'too-many-pixels', not 'unreadable'. A perfectly readable picture that
      // is merely enormous must not be reported as a broken file.
      expect(error.reason).toBe('too-many-pixels');
    });
  });

  /** ⚠️ And the other direction: an image just under the cap is processed. */
  it('and processes one just under it', async () => {
    const side = Math.floor(Math.sqrt(MAX_INPUT_PIXELS)) - 100;
    const ok = await sharp({
      create: { width: side, height: side, channels: 3, background: { r: 10, g: 120, b: 200 } },
    })
      .jpeg({ quality: 80 })
      .toBuffer();

    const processed = await processImage(ok);
    expect(processed.variants.length).toBe(VARIANT_WIDTHS.length);
  });
});

/**
 * ⛔ A MECHANISM WITH NO WAY IN IS NOT A FEATURE.
 *
 * The issue says to measure the container, not the laptop — "a measurement is
 * only valid in the environment it was taken in, and this one's whole point is a
 * memory ceiling". My machine has 16 cores and no cgroup limit and can say
 * nothing useful about either.
 */
describe('the memory measurement reaches the droplet', () => {
  const dockerfile = readFileSync('Dockerfile', 'utf8');
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
    scripts: Record<string, string>;
    dependencies?: Record<string, string>;
  };

  it('is bundled and copied into the image', () => {
    expect(pkg.scripts['build:variants-check']).toContain('src/media/cli-variants-check.ts');
    expect(dockerfile).toContain('build:variants-check');
    expect(dockerfile).toContain('variants-check.cjs');
  });

  /**
   * ⛔ sharp is a NATIVE module and must not be bundled into the .cjs — it has
   * to be resolved from node_modules at runtime, where the linux-x64 binary is.
   */
  it('leaves sharp external rather than bundling a native module', () => {
    expect(pkg.scripts['build:variants-check']).toContain('--external:sharp');
  });

  it('sharp and blurhash are runtime dependencies', () => {
    expect(pkg.dependencies?.sharp).toBeTruthy();
    expect(pkg.dependencies?.blurhash).toBeTruthy();
  });

  /** ⛔ The control: a string search that matches nothing looks like one that matches. */
  it('and the search can miss', () => {
    expect(dockerfile).not.toContain('variants-check-that-does-not-exist.cjs');
  });
});

describe('⛔ #334 what is WRITTEN is what the reader is OFFERED', () => {
  /**
   * ⭐ The whole chain for a narrow picture: the variants processImage really
   * writes, then the srcset a published post really carries for that original.
   * The writer and the srcset each had their own copy of "skip anything wider",
   * and only one of them had it — so this drives both and compares them.
   */
  it('a 1000px original: two variants written, and exactly those two offered', async () => {
    const processed = await processImage(await image(1000, 750));
    const written = processed.variants.map((v) => v.suffix);
    expect(written).toEqual(['-400.webp', '-800.webp']);

    const src = `https://${DEFAULT_MEDIA_HOST}/posts/2026/10/01NARROW.png`;
    const { html } = await renderPost({
      type: 'doc',
      content: [{ type: 'blogImage', attrs: { src, alt: 'narrow', width: processed.width, height: processed.height, blurhash: processed.blurhash } }],
    });
    const offered = (/srcset="([^"]*)"/.exec(html)?.[1] ?? '')
      .split(',')
      .map((c) => c.trim().split(' ')[0] ?? '')
      .filter((url) => url !== src)
      .map((url) => url.replace(/^.*01NARROW/, ''));
    expect(offered).toEqual(written);
  });
});
