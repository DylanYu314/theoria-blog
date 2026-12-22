import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  TITLE_MAX_LINES,
  cardKey,
  renderCard,
  sharpSettings,
  uncoveredCharacters,
} from '../src/og/card';

/**
 * ⭐ #118. The card, measured on the PNG — not on the SVG, and not on "it returned".
 * ⛔ Tofu is not an error, so "it rendered" proves nothing: these count INK.
 */

const DATE = 1_790_000_000;

/** Pixel rows (in the title area) holding any dark pixel, grouped into lines of text. */
async function titleLines(png: Buffer): Promise<{ lines: number; inkRows: number; lowestInk: number }> {
  const { data, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
  // ⚠️ Between the site name (ends ~y=110) and the footer (starts ~y=515), and right of
  // the blue bar: the title is the only thing drawn here.
  const top = 140;
  const bottom = 500;
  const inked: boolean[] = [];
  for (let y = top; y < bottom; y++) {
    let dark = false;
    for (let x = 60; x < info.width - 40 && !dark; x++) dark = data[y * info.width + x]! < 110;
    inked.push(dark);
  }
  let lines = 0;
  let gap = Infinity;
  let lowestInk = -1;
  inked.forEach((dark, i) => {
    if (dark) {
      if (gap > 10) lines++;
      gap = 0;
      lowestInk = top + i;
    } else gap++;
  });
  return { lines, inkRows: inked.filter(Boolean).length, lowestInk };
}

describe('the card is a real image of the size a preview asks for', () => {
  it('a 1200×630 PNG', async () => {
    const meta = await sharp(await renderCard({ title: 'Folders', publishedAt: DATE })).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['png', CARD_WIDTH, CARD_HEIGHT]);
  });

  /** ⛔ Part 10: under the variants' limits, in the same 384 MB, read back from sharp. */
  it('is drawn with sharp at concurrency 1 and no cache', () => {
    expect(sharpSettings()).toEqual({ concurrency: 1, cacheMemory: 0 });
  });
});

describe('⛔ a CJK title is drawn, not tofu', () => {
  it('a Chinese title puts ink where the title goes', async () => {
    const { inkRows } = await titleLines(await renderCard({ title: '数学笔记', publishedAt: DATE }));
    expect(inkRows).toBeGreaterThan(40);
  });

  /** ⛔ The control: the same measurement on an empty title finds nothing to count. */
  it('control: a blank title has no ink there — so the count above means glyphs', async () => {
    const { inkRows } = await titleLines(await renderCard({ title: ' ', publishedAt: DATE }));
    expect(inkRows).toBe(0);
  });

  it('every hanzi of everyday Chinese is covered, and a rare one is not', () => {
    expect(uncoveredCharacters('数学笔记：从零开始学习线性代数')).toEqual([]);
    expect(uncoveredCharacters('SQLite 的 FTS5——“二元分词”…')).toEqual([]);
    // 𠀀 is CJK Extension B, far outside GB2312; 😀 is in no font here.
    expect(uncoveredCharacters('a 𠀀 b 😀')).toEqual(['𠀀', '😀']);
  });
});

/** The leftmost and rightmost columns holding ink in the title area. */
async function inkWidth(png: Buffer): Promise<number> {
  const { data, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
  let left = Infinity;
  let right = -1;
  for (let y = 140; y < 500; y++) {
    for (let x = 60; x < info.width - 40; x++) {
      if (data[y * info.width + x]! < 110) {
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
  }
  return right - left;
}

describe('Latin comes from the Latin font', () => {
  /**
   * ⛔ With the CJK font alone, "Your Name’s Blog" drew a full-width gap after the
   * apostrophe: a CJK font sets ’ one em wide. Ten of them measure the difference.
   */
  it('ten curly quotes are narrow, as in English type', async () => {
    expect(await inkWidth(await renderCard({ title: '’’’’’’’’’’', publishedAt: DATE }))).toBeLessThan(400);
  });

  /** ⛔ The control: ten full-width characters of the same count ARE wide. */
  it('control: ten hanzi measure wide, so the ruler can tell', async () => {
    expect(await inkWidth(await renderCard({ title: '数数数数数数数数数数', publishedAt: DATE }))).toBeGreaterThan(600);
  });
});

describe('a very long title does something deliberate', () => {
  const LONG =
    'A post with a deliberately, extravagantly, unreasonably long title that runs on well past the point where any list column could hope to contain it, and then keeps going for good measure, and further still';

  it(`stops at ${TITLE_MAX_LINES} lines, and nothing runs into the footer`, async () => {
    const { lines, lowestInk } = await titleLines(await renderCard({ title: LONG, publishedAt: DATE }));
    expect(lines).toBe(TITLE_MAX_LINES);
    expect(lowestInk).toBeLessThan(470);
  });

  /** ⛔ The control: the line counter can count 1 and 2 as well as 3. */
  it('control: a short title is one line, and a middling one two', async () => {
    expect((await titleLines(await renderCard({ title: 'Folders', publishedAt: DATE }))).lines).toBe(1);
    expect(
      (await titleLines(await renderCard({ title: 'Notes on SQLite: the foreign keys that were decorative', publishedAt: DATE }))).lines,
    ).toBe(2);
  });
});

describe('the key is what is drawn', () => {
  it('a new title is a new key; the same title is the same key', () => {
    const a = cardKey('01POST', { title: 'One', publishedAt: DATE });
    expect(cardKey('01POST', { title: 'One', publishedAt: DATE })).toBe(a);
    expect(cardKey('01POST', { title: 'Two', publishedAt: DATE })).not.toBe(a);
    expect(a).toMatch(/^og\/01POST-[0-9a-f]{16}\.png$/);
  });

  it('the date is drawn too, so it is in the key', () => {
    expect(cardKey('01POST', { title: 'One', publishedAt: DATE })).not.toBe(
      cardKey('01POST', { title: 'One', publishedAt: DATE + 86_400 * 3 }),
    );
  });
});
