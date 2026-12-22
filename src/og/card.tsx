import { SITE, SITE_NAME_SET } from '@/site';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import satori from 'satori';
import sharp from 'sharp';
import { dateIn } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { sharpSettings } from '@/media/variants';

/**
 * ⭐ #118. The social card for a post: the picture a link preview shows.
 *
 * Satori lays the card out and draws it as SVG, with every glyph already a `<path>`;
 * sharp, which the image already has for the variants, turns that into a PNG. So the
 * rasteriser needs no font, and there is one new dependency rather than two.
 *
 * ⛔ Part 10: satori and sharp are memory spikes, so this runs AT PUBLISH and never on
 * a request. A reader fetching a card gets a file from R2.
 */

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

/**
 * ⚠️ Part of every card's key. Bump it when the design changes, or a post keeps its
 * old card until its title does: the key is what decides whether to draw again.
 */
export const CARD_VERSION = 1;

/** ⚠️ At most this many lines of title; the rest is an ellipsis, never off the canvas. */
export const TITLE_MAX_LINES = 3;

const ASSETS = join(process.cwd(), 'assets', 'og');
const COVERAGE_FILE = join(ASSETS, 'coverage.txt');

/**
 * ⚠️ TWO fonts. A CJK font draws Latin punctuation at CJK widths: with Noto Sans SC
 * alone the card read "Your Name’ s Blog", a full-width gap after the apostrophe.
 *
 * ⛔ What keeps Latin in the Latin font is the SUBSETS. I first wrote that satori
 * takes "the first font that has it" and put Latin first — then swapped this array,
 * and separately the style's fontFamily, and the width test stayed green both times,
 * because assets/og/subset.py gives ASCII, Latin-1 and general punctuation ONLY to
 * Noto Sans: the CJK subset has no ’ to offer.
 *
 * ⚠️ Measured with a CJK subset that DID hold Latin: then the style's fontFamily
 * order decides — Latin-first stayed right, CJK-first broke three tests. So that order
 * is a second line that today cannot be seen working. The ranges are the rule; the
 * order stays Latin-first so a future subset with Latin in it still comes out right.
 */
const FONTS = [
  { name: 'CardLatin', file: 'NotoSans-Bold-subset.otf' },
  { name: 'CardCJK', file: 'NotoSansSC-Bold-subset.otf' },
] as const;

let fonts: { name: string; data: Buffer; weight: 700; style: 'normal' }[] | undefined;
let coverage: Set<string> | undefined;

/** Read once and kept: 1.6 MB together, and every card needs them. */
function cardFonts() {
  fonts ??= FONTS.map(({ name, file }) => ({
    name,
    data: readFileSync(join(ASSETS, file)),
    weight: 700 as const,
    style: 'normal' as const,
  }));
  return fonts;
}

function covered(): Set<string> {
  coverage ??= new Set(readFileSync(COVERAGE_FILE, 'utf8'));
  return coverage;
}

export interface CardInput {
  title: string;
  /** Unix seconds; the date shown under the title. */
  publishedAt: number | null;
  /** ⭐ #349. The language of the title, which the date is written in too. */
  locale?: Locale;
}

/**
 * ⛔ TOFU IS NOT AN ERROR. A character the font does not hold draws as nothing: the
 * PNG is valid, the job succeeds, and the card cannot be read. So the title is
 * checked against what the subsets ACTUALLY hold (assets/og/coverage.txt, read back
 * from the fonts' own cmaps) and the caller makes no card at all rather than a broken
 * one. Whitespace is never drawn, so it never counts.
 */
export function uncoveredCharacters(text: string): string[] {
  const have = covered();
  return [...new Set([...text].filter((ch) => !/\s/u.test(ch) && !have.has(ch)))];
}

export const cardDate = (publishedAt: number | null, locale: Locale = 'en'): string => dateIn(locale, publishedAt);

/**
 * ⭐ The card's identity is what is DRAWN on it. A new title gives a new key, so a new
 * url — the 4-hour cache on img.yoursite.example cannot serve the old picture — and a save
 * that changes nothing drawn finds the same key and draws nothing.
 */
export function cardKey(postId: string, input: CardInput): string {
  const hash = createHash('sha256')
    .update(JSON.stringify({ v: CARD_VERSION, title: input.title, date: cardDate(input.publishedAt, input.locale) }))
    .digest('hex')
    .slice(0, 16);
  return `og/${postId}-${hash}.png`;
}

/** Shorter titles get bigger type, so a two-word title does not sit in a corner. */
export function titleSize(title: string): number {
  const length = [...title].length;
  if (length <= 30) return 76;
  if (length <= 60) return 64;
  return 54;
}

/**
 * ⚠️ Colours are the LIGHT theme's tokens from public/post.css, written out: the card
 * is a file, it has no theme, and a link preview is usually on a light page.
 */
const INK = '#1c1c1c';
const MUTED = '#5c5c5c';
const GROUND = '#fdfdfc';
const LINK = '#1155cc';

export function cardSvg(input: CardInput): Promise<string> {
  const size = titleSize(input.title);
  return satori(
    <div
      style={{
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '72px 80px',
        background: GROUND,
        borderLeft: `16px solid ${LINK}`,
        fontFamily: 'CardLatin, CardCJK',
      }}
    >
      <div style={{ display: 'flex', fontSize: 30, color: MUTED }}>{SITE_NAME_SET}</div>
      <div
        style={{
          display: 'block',
          fontSize: size,
          lineHeight: 1.2,
          color: INK,
          lineClamp: TITLE_MAX_LINES,
          overflow: 'hidden',
        }}
      >
        {input.title}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 28, color: MUTED }}>
        <span>{cardDate(input.publishedAt, input.locale)}</span>
        <span>{SITE.domain}</span>
      </div>
    </div>,
    {
      width: CARD_WIDTH,
      height: CARD_HEIGHT,
      fonts: cardFonts(),
    },
  );
}

/**
 * The PNG. ⚠️ sharp is configured ONCE, in src/media/variants.ts (concurrency 1, no
 * cache), which this module imports — so a card is drawn under the same limits as a
 * variant, in the same 384 MB, and there is one place those numbers live.
 */
export async function renderCard(input: CardInput): Promise<Buffer> {
  const svg = await cardSvg(input);
  return sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();
}

/** ⚠️ For the test that holds the card to the variants' settings — see variants.ts. */
export { sharpSettings };
