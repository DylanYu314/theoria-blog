import type { MediaConfig } from './r2';
import { getObject, publicUrl, putObject, setImmutable } from './r2';
import { UPLOAD_TYPES } from './upload-limits';
import { VARIANT_FORMAT, cleanOriginal, processImage, variantKey } from './variants';

/**
 * Take an uploaded original and produce its variants. Issue #111.
 *
 * ⛔ AFTER the upload, never during it. §2.4 calls this "a job", and the reason
 * is the same one behind the presigned PUT: a 10 MB image and sharp's working
 * buffers must not both be in a 384 MB container while a reader waits.
 *
 * ⚠️ So this runs on an ADMIN request, triggered once the browser's PUT to R2
 * has finished. It is not on any reader's path, and Next's own optimiser is off
 * entirely (`images: { unoptimized: true }`).
 */

export interface ProcessResult {
  key: string;
  width: number;
  height: number;
  blurhash: string;
  variants: { width: number; key: string; url: string; bytes: number }[];
  /** ⭐ #309. Why the original kept the four-hour cache, or null when it has the year. */
  cacheNote: string | null;
}

/** The type an upload key was minted with — its extension came from the type (upload.ts). */
function typeOfKey(key: string): string {
  const type = Object.entries(UPLOAD_TYPES).find(([, extension]) => key.endsWith(`.${extension}`))?.[0];
  if (!type) throw new Error(`${key} has no extension this service mints`);
  return type;
}

/**
 * ⛔ Never fails the upload. The picture is already stored and works; without this it is
 * cached for four hours and not a year. But it says so, in the log and in the response.
 */
async function cacheOriginal(config: MediaConfig, key: string): Promise<string | null> {
  try {
    await setImmutable(config, key, typeOfKey(key));
    return null;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`[media] ${reason}`);
    return reason;
  }
}

export async function processUpload(config: MediaConfig, key: string): Promise<ProcessResult> {
  const uploaded = await getObject(config, key);
  const cleaned = await cleanOriginal(uploaded);
  const processed = await processImage(cleaned ?? uploaded);
  /**
   * ⛔ #408. Over the one the browser sent, before anything links to it. If this write fails
   * the upload fails: a photo that quietly kept its position is the thing being prevented.
   */
  if (cleaned) await putObject(config, key, cleaned, typeOfKey(key));

  const variants: ProcessResult['variants'] = [];
  for (const variant of processed.variants) {
    const target = variantKey(key, variant.suffix);
    /**
     * ⛔ Sequential, not Promise.all. Four concurrent uploads means four
     * buffers resident at once, and the whole point of concurrency(1) is that
     * this container does one thing at a time.
     */
    await putObject(config, target, variant.bytes, `image/${VARIANT_FORMAT}`);
    variants.push({
      width: variant.width,
      key: target,
      url: publicUrl(config, target),
      bytes: variant.bytes.byteLength,
    });
  }

  // A replaced original was written with the year already.
  const cacheNote = cleaned ? null : await cacheOriginal(config, key);

  return {
    key,
    width: processed.width,
    height: processed.height,
    blurhash: processed.blurhash,
    variants,
    cacheNote,
  };
}
