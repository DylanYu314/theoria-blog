/**
 * ⛔ #408. Cuts what a picture says about where and when it was taken out of the FILE,
 * without decoding it: EXIF (the GPS position), XMP, IPTC and text notes.
 *
 * ⭐ By hand, and not with sharp, because of a measurement. Encoding the picture again took
 * the container from 267 MB to 369 MB of its 384. These blocks sit between the picture's
 * own, so leaving them out costs nothing and changes no pixel. The colour profile stays.
 *
 * Returns null when there was nothing to cut.
 */
export function cutHiddenData(file: Buffer, format: string, orientation: number): Buffer | null {
  if (format === 'jpeg') return cutJpeg(file, orientation);
  if (format === 'png') return cutPng(file);
  if (format === 'webp') return cutWebp(file);
  return null;
}

/** Which way is up, and nothing else. Without it a phone's photo is shown lying down. */
function orientationBlock(orientation: number): Buffer {
  return Buffer.from([
    0xff, 0xe1, 0, 34, ...Buffer.from('Exif\0\0MM\0*', 'latin1'), 0, 0, 0, 8,
    0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0,
  ]);
}

/** APP1 is EXIF and XMP, APP13 is IPTC, FE is a comment. APP2, the colour profile, is kept. */
const JPEG_CUT = new Set([0xe1, 0xed, 0xfe]);

function cutJpeg(file: Buffer, orientation: number): Buffer | null {
  const kept: Buffer[] = [file.subarray(0, 2)];
  if (orientation > 1) kept.push(orientationBlock(orientation));
  let cut = false;
  let at = 2;
  while (at + 4 <= file.length && file[at] === 0xff) {
    const marker = file[at + 1]!;
    if (marker === 0xff) {
      at += 1; // padding
      continue;
    }
    // The picture itself starts here, and has no more blocks in front of it.
    if (marker === 0xda) {
      // ⛔ Up to the END of this picture: a phone may add a second one after it, whole, with
      // its own EXIF and its own position.
      const end = endOfPicture(file, at);
      if (end < file.length) cut = true;
      kept.push(file.subarray(at, end));
      return cut ? Buffer.concat(kept) : null;
    }
    const next = at + 2 + file.readUInt16BE(at + 2);
    if (JPEG_CUT.has(marker)) cut = true;
    else kept.push(file.subarray(at, next));
    at = next;
  }
  throw new Error('this JPEG has no picture where one should start');
}

/** Just past FF D9. Inside picture data an FF is always followed by 00 or a restart mark. */
function endOfPicture(file: Buffer, from: number): number {
  const end = file.indexOf(Buffer.from([0xff, 0xd9]), from);
  return end === -1 ? file.length : end + 2;
}

const PNG_CUT = new Set(['eXIf', 'iTXt', 'tEXt', 'zTXt', 'tIME']);

function cutPng(file: Buffer): Buffer | null {
  const kept: Buffer[] = [file.subarray(0, 8)];
  let cut = false;
  for (let at = 8; at + 12 <= file.length; ) {
    const next = at + 12 + file.readUInt32BE(at);
    if (PNG_CUT.has(file.toString('latin1', at + 4, at + 8))) cut = true;
    else kept.push(file.subarray(at, next));
    at = next;
  }
  return cut ? Buffer.concat(kept) : null;
}

function cutWebp(file: Buffer): Buffer | null {
  const kept: Buffer[] = [];
  let cut = false;
  for (let at = 12; at + 8 <= file.length; ) {
    const size = file.readUInt32LE(at + 4);
    const next = at + 8 + size + (size % 2);
    const name = file.toString('latin1', at, at + 4);
    if (name === 'EXIF' || name === 'XMP ') cut = true;
    else kept.push(Buffer.from(file.subarray(at, next)));
    at = next;
  }
  if (!cut) return null;
  // The header says which blocks to expect: 8 is EXIF, 4 is XMP.
  const header = kept.find((chunk) => chunk.toString('latin1', 0, 4) === 'VP8X');
  if (header) header[8]! &= ~(8 | 4);
  const body = Buffer.concat(kept);
  const riff = Buffer.from(file.subarray(0, 12));
  riff.writeUInt32LE(body.length + 4, 4);
  return Buffer.concat([riff, body]);
}
