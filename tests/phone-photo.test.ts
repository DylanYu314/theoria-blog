import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decode as decodeBlurhash } from 'blurhash';
import { processUpload } from '../src/media/process';
import { cleanOriginal, processImage } from '../src/media/variants';
import type { MediaConfig } from '../src/media/r2';

/**
 * ⛔ #408. A phone photo, through the whole upload: read from a small R2, and asserted on
 * what is stored there afterwards. Red on top and blue below, once it is the right way up.
 */
const KEY = 'posts/2026/12/01M2WWABCDEFGHJKMNPQRSTVWX.jpg';

let server: Server;
let config: MediaConfig;
let objects: Map<string, Buffer>;
let types: Map<string, string | undefined>;
let refuseOriginal: boolean;
beforeEach(async () => {
  objects = new Map();
  types = new Map();
  refuseOriginal = false;
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const path = request.url!.replace('/media/', '');
      if (request.method === 'GET') return void response.writeHead(200).end(objects.get(path));
      if (request.headers['x-amz-copy-source']) return void response.writeHead(200).end('<CopyObjectResult/>');
      if (refuseOriginal && path === KEY) return void response.writeHead(403).end();
      objects.set(path, Buffer.concat(chunks));
      types.set(path, `${request.headers['content-type']} ${request.headers['cache-control']}`);
      response.writeHead(200).end();
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
  config = {
    accountId: 'a', accessKeyId: 'A', secretAccessKey: 's', bucket: 'media', publicHost: 'img.example',
    endpointOverride: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  };
});
afterEach(() => new Promise<void>((done) => server.close(() => done())));

/** 600 wide and 900 tall once turned; stored 900x600 with "turn me 90° clockwise". */
async function phonePhoto(): Promise<Buffer> {
  const half = (background: string) => sharp({ create: { width: 450, height: 600, channels: 3, background } }).png().toBuffer();
  return sharp({ create: { width: 900, height: 600, channels: 3, background: 'white' } })
    .composite([
      { input: await half('#ff0000'), left: 0, top: 0 },
      { input: await half('#0000ff'), left: 450, top: 0 },
    ])
    .jpeg()
    .withExif({ IFD0: { Make: 'SecretPhone' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' } })
    .withMetadata({ orientation: 6 })
    .toBuffer();
}

/** Tag 0x8825 is the pointer to the GPS block, in either byte order. */
const hasPosition = (exif?: Buffer) => !!exif && (exif.includes(Buffer.from([0x88, 0x25])) || exif.includes(Buffer.from([0x25, 0x88])));

/** As a browser shows it: the note about turning is obeyed. */
const seen = (image: Buffer) => sharp(image).autoOrient().png().toBuffer();
const pixel = async (stored: Buffer, where: 'top' | 'bottom') => {
  const image = await seen(stored);
  const { width, height } = await sharp(image).metadata();
  const top = where === 'top' ? 10 : height! - 20;
  const [r, , b] = await sharp(image).extract({ left: Math.floor(width! / 2), top, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  return r! > b! ? 'red' : 'blue';
};

describe('⛔ a photo taken upright', () => {
  it('the control: the fixture is lying down, and says where it was taken', async () => {
    const meta = await sharp(await phonePhoto()).metadata();
    expect([meta.width, meta.height, meta.orientation]).toEqual([900, 600, 6]);
    expect(meta.exif!.includes('SecretPhone')).toBe(true);
    expect(hasPosition(meta.exif)).toBe(true);
  });

  it('is the right way up everywhere: the original, each variant, the size and the placeholder', async () => {
    objects.set(KEY, await phonePhoto());
    const result = await processUpload(config, KEY);
    expect([result.width, result.height]).toEqual([600, 900]);
    expect(objects.size).toBe(2); // the original and the 400
    for (const [key, bytes] of objects) {
      const { autoOrient } = await sharp(bytes).metadata();
      expect(autoOrient.height / autoOrient.width, key).toBeCloseTo(1.5);
      expect([await pixel(bytes, 'top'), await pixel(bytes, 'bottom')], key).toEqual(['red', 'blue']);
    }
    const placeholder = decodeBlurhash(result.blurhash, 2, 8);
    expect(placeholder[0]!).toBeGreaterThan(placeholder[2]!);
  });

  it('⛔ carries nothing but which way is up: no position, and not one byte of the phone', async () => {
    objects.set(KEY, await phonePhoto());
    await processUpload(config, KEY);
    for (const [key, bytes] of objects) {
      const meta = await sharp(bytes).metadata();
      expect([meta.xmp, meta.iptc], key).toEqual([undefined, undefined]);
      expect(bytes.includes('SecretPhone'), key).toBe(false);
      expect(hasPosition(meta.exif), key).toBe(false);
    }
    expect(types.get(KEY)).toBe('image/jpeg public, max-age=31536000, immutable');
  });

  it('⛔ when the clean one cannot be stored, the upload fails instead of keeping the position', async () => {
    objects.set(KEY, await phonePhoto());
    refuseOriginal = true;
    await expect(processUpload(config, KEY)).rejects.toThrow(/403/);
  });
});

describe('⛔ cut, not encoded again', () => {
  const pixels = (image: Buffer) => sharp(image).raw().toBuffer();

  it.each(['jpeg', 'png', 'webp'] as const)('a %s loses the position and no pixel', async (format) => {
    const file = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#336699' } })
      .withExif({ IFD0: { Make: 'SecretPhone' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' } })
      .toFormat(format)
      .toBuffer();
    expect(hasPosition((await sharp(file).metadata()).exif)).toBe(true); // the control
    const clean = (await cleanOriginal(file))!;
    expect(clean.includes('SecretPhone')).toBe(false);
    expect((await sharp(clean).metadata()).exif).toBeUndefined();
    expect((await pixels(clean)).equals(await pixels(file))).toBe(true);
    // ⚠️ A WebP's header promises the blocks that follow. sharp forgives a broken promise.
    if (format === 'webp') expect(clean[clean.indexOf('VP8X') + 8]! & (8 | 4)).toBe(0);
  });

  it('⛔ a second picture behind the first goes too: phones keep one there, with its own position', async () => {
    const plain = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#336699' } }).jpeg().toBuffer();
    const clean = (await cleanOriginal(Buffer.concat([plain, await phonePhoto()])))!;
    expect(clean.equals(plain)).toBe(true);
  });
});

describe('what is left alone', () => {
  it('a picture with nothing to take out is not encoded again', async () => {
    const plain = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#336699' } }).jpeg().toBuffer();
    objects.set(KEY, plain);
    await processUpload(config, KEY);
    expect(objects.get(KEY)!.equals(plain)).toBe(true);
  });

  it('⛔ a colour profile is kept: a phone writes wider colours than sRGB', async () => {
    const wide = await sharp(await phonePhoto()).withIccProfile('p3').withMetadata({ orientation: 6 }).toBuffer();
    expect((await sharp(wide).metadata()).icc).toBeDefined(); // the control
    expect((await sharp((await cleanOriginal(wide))!).metadata()).icc).toBeDefined();
  });

  it('⛔ a kind I cannot clean is refused, and says why', async () => {
    const avif = await sharp(await phonePhoto()).withExif({ IFD0: { Make: 'SecretPhone' } }).avif({ effort: 0 }).toBuffer();
    await expect(cleanOriginal(avif)).rejects.toThrow(/where it was taken/);
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8])('orientation %i: a small copy looks as the original does', async (orientation) => {
    const flat = await sharp(await phonePhoto()).jpeg().toBuffer();
    const photo = await sharp(flat).withMetadata({ orientation }).toBuffer();
    expect((await sharp(photo).metadata()).orientation).toBe(orientation); // the control
    const { variants } = await processImage(photo);
    expect((await sharp(variants[0]!.bytes).metadata()).width).toBe(400); // what its name, -400, promises
    const small = await sharp(await seen(photo)).resize(8, 8, { fit: 'fill' }).removeAlpha().raw().toBuffer();
    const made = await sharp(variants[0]!.bytes).resize(8, 8, { fit: 'fill' }).removeAlpha().raw().toBuffer();
    const worst = Math.max(...small.map((value, index) => Math.abs(value - made[index]!)));
    expect(worst).toBeLessThan(60);
  });

  it('bytes that are no picture are left for processImage to refuse by name', async () => {
    expect(await cleanOriginal(Buffer.from('not a picture'))).toBeNull();
  });
});
