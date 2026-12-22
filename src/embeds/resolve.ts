import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import type { Db } from '@/db/client';
import { linkEmbeds } from '@/db/schema';
import { mediaConfig, MediaNotConfigured, publicUrl, putObject } from '@/media/r2';
import type { MediaConfig } from '@/media/r2';
import { MAX_INPUT_PIXELS } from '@/media/variants';
import { guardedGet, IMAGE_LIMIT_BYTES, PAGE_LIMIT_BYTES } from './guarded-get';
import type { GuardedGetOptions, GuardedResponse } from './guarded-get';
import { MAX_TITLE, pageMeta, youtubeId } from './metadata';

/**
 * ⭐ #245. A post's link embeds, turned into what its page will show — at PUBLISH,
 * never on a read, and never in the way: an embed that cannot be fetched becomes a
 * plain link and a note, and the post publishes anyway.
 *
 * ⛔ Reading the post sends nothing to a third party. The thumbnail is fetched
 * through the SSRF guard and RE-HOSTED to R2; the card and the YouTube facade only
 * ever name the media host. With no R2 there is no thumbnail, rather than a
 * provider's url in its place.
 */

export const EMBED_TTL_SECONDS = 30 * 86_400;
export const MAX_EMBEDS_PER_POST = 20;
export const THUMBNAIL_WIDTH = 640;
/**
 * ⚠️ For ALL of a post's embeds together. Each fetch has its own 5 s limit, but
 * twenty of them in a row is a publish button that hangs for over a minute and a
 * half; past this budget the rest are plain links, and the note says so.
 */
export const RESOLVE_BUDGET_MS = 20_000;

export interface EmbedView {
  url: string;
  kind: 'youtube' | 'link';
  videoId: string | null;
  title: string | null;
  description: string | null;
  siteName: string | null;
  /** On the media host, or null. */
  thumbnailUrl: string | null;
}

export function urlHash(url: string): string {
  return createHash('sha256').update(url).digest('hex').slice(0, 32);
}

/** Every linkEmbed url in a stored document, in order, once each. */
export function embedUrlsIn(doc: unknown): string[] {
  const urls: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node === null || typeof node !== 'object') return;
    const record = node as { type?: unknown; attrs?: { url?: unknown }; content?: unknown };
    if (record.type === 'linkEmbed' && typeof record.attrs?.url === 'string') urls.push(record.attrs.url);
    if (record.content !== undefined) walk(record.content);
  };
  walk(doc);
  return [...new Set(urls)];
}

export interface ResolveDeps {
  get?: (url: string, options: GuardedGetOptions) => Promise<GuardedResponse>;
  config?: () => MediaConfig;
  put?: (config: MediaConfig, key: string, body: Buffer, contentType: string) => Promise<void>;
  now?: number;
  /** Milliseconds for all of them; RESOLVE_BUDGET_MS by default. */
  budgetMs?: number;
  /** ⚠️ Tests only: the clock the budget is measured against. */
  clock?: () => number;
  /** ⚠️ Tests only: the sharp step, so a test can prove it is never reached. */
  decode?: (raster: Buffer) => Promise<Buffer>;
}

export interface Resolved {
  views: Map<string, EmbedView>;
  /** One sentence per embed that is a plain link, or a card without its picture. */
  notes: string[];
}

export async function resolveEmbeds(db: Db, urls: string[], deps: ResolveDeps = {}): Promise<Resolved> {
  const now = deps.now ?? Math.floor(Date.now() / 1000);
  const views = new Map<string, EmbedView>();
  const notes: string[] = [];
  const clock = deps.clock ?? Date.now;
  const deadline = clock() + (deps.budgetMs ?? RESOLVE_BUDGET_MS);
  let outOfTime = 0;

  for (const url of urls.slice(0, MAX_EMBEDS_PER_POST)) {
    const cached = db.select().from(linkEmbeds).where(eq(linkEmbeds.urlHash, urlHash(url))).get();
    if (cached && cached.expiresAt > now && cached.url === url) {
      views.set(url, toView(cached));
      continue;
    }
    if (clock() >= deadline) {
      outOfTime++;
      continue;
    }
    try {
      const fetched = await fetchEmbed(url, deps);
      notes.push(...fetched.notes);
      const row = { ...fetched.view, urlHash: urlHash(url), fetchedAt: now, expiresAt: now + EMBED_TTL_SECONDS };
      db.insert(linkEmbeds).values(row).onConflictDoUpdate({ target: linkEmbeds.urlHash, set: row }).run();
      views.set(url, fetched.view);
    } catch (error) {
      // ⚠️ Not stored: a failure is retried by the next publish, and a row would make
      // a temporary outage look like a permanent answer for thirty days.
      notes.push(`${url} is a plain link: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (outOfTime > 0) {
    notes.push(`${outOfTime} embed${outOfTime === 1 ? ' was' : 's were'} not fetched in time and ${outOfTime === 1 ? 'is a plain link' : 'are plain links'}; publishing again fetches the rest`);
  }
  if (urls.length > MAX_EMBEDS_PER_POST) {
    notes.push(`only the first ${MAX_EMBEDS_PER_POST} embeds were fetched; the rest are plain links`);
  }
  return { views, notes };
}

function toView(row: typeof linkEmbeds.$inferSelect): EmbedView {
  return {
    url: row.url,
    kind: row.kind,
    videoId: row.videoId,
    title: row.title,
    description: row.description,
    siteName: row.siteName,
    thumbnailUrl: row.thumbnailUrl,
  };
}

async function fetchEmbed(url: string, deps: ResolveDeps): Promise<{ view: EmbedView; notes: string[] }> {
  const get = deps.get ?? guardedGet;
  const notes: string[] = [];
  const videoId = youtubeId(url);

  if (videoId) {
    // ⭐ The video id is in the url, so no page is fetched — only the title, from
    // YouTube's own JSON, through the same guard. Its `html` field is never read.
    let title: string | null = null;
    try {
      const watch = `https://www.youtube.com/watch?v=${videoId}`;
      const json = await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, {
        overLimit: 'refuse',
        limitBytes: 64 * 1024,
        accept: 'application/json',
      });
      const parsed = JSON.parse(json.body.toString('utf8')) as { title?: unknown };
      title = typeof parsed.title === 'string' ? parsed.title.slice(0, MAX_TITLE) : null;
    } catch {
      title = null;
    }
    const thumbnailUrl = await rehost(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, url, deps, notes);
    return { view: { url, kind: 'youtube', videoId, title, description: null, siteName: 'YouTube', thumbnailUrl }, notes };
  }

  const page = await get(url, { overLimit: 'truncate', limitBytes: PAGE_LIMIT_BYTES, accept: 'text/html,application/xhtml+xml' });
  if (!/^\s*(text\/html|application\/xhtml\+xml)/i.test(page.contentType)) {
    throw new Error(`it is ${page.contentType || 'not a page'}, not a page`);
  }
  const meta = pageMeta(page.body.toString('utf8'), page.url);
  if (!meta.title) throw new Error('the page has no title to show');
  const thumbnailUrl = meta.image ? await rehost(meta.image, url, deps, notes) : null;
  return {
    view: { url, kind: 'link', videoId: null, title: meta.title, description: meta.description, siteName: meta.siteName, thumbnailUrl },
    notes,
  };
}

/**
 * ⛔ #279. What a picture IS, from its first bytes — never from `Content-Type`, which
 * is the sender's claim, and never by asking sharp, which would already have parsed
 * it. An SVG goes to librsvg, and a page I link to chooses its own preview image; so
 * only these five raster formats are decoded, and anything else is no picture.
 */
export function rasterFormat(bytes: Buffer): 'jpeg' | 'png' | 'gif' | 'webp' | 'avif' | null {
  const at = (offset: number, text: string) => bytes.subarray(offset, offset + text.length).toString('latin1') === text;
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (at(0, '\x89PNG\r\n\x1a\n')) return 'png';
  if (at(0, 'GIF87a') || at(0, 'GIF89a')) return 'gif';
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'webp';
  if (at(4, 'ftyp') && (at(8, 'avif') || at(8, 'avis'))) return 'avif';
  return null;
}

/**
 * ⛔ The thumbnail, fetched through the guard and written to R2 as webp. Any failure
 * is a card WITHOUT a picture — never the provider's url in its place.
 */
/** The re-hosted thumbnail: 640 wide at most, webp, under the variants' pixel cap. */
function toThumbnail(raster: Buffer): Promise<Buffer> {
  return sharp(raster, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .resize({ width: THUMBNAIL_WIDTH, withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
}

async function rehost(imageUrl: string, pageUrl: string, deps: ResolveDeps, notes: string[]): Promise<string | null> {
  let config: MediaConfig;
  try {
    config = (deps.config ?? mediaConfig)();
  } catch (error) {
    if (error instanceof MediaNotConfigured) {
      notes.push(`${pageUrl} has no picture: ${error.message}`);
      return null;
    }
    throw error;
  }
  try {
    const image = await (deps.get ?? guardedGet)(imageUrl, { overLimit: 'refuse', limitBytes: IMAGE_LIMIT_BYTES, accept: 'image/*' });
    if (!/^\s*image\//i.test(image.contentType)) throw new Error(`the picture is ${image.contentType || 'not an image'}`);
    // ⛔ #279. BEFORE sharp is called — see rasterFormat.
    if (!rasterFormat(image.body)) throw new Error('the picture is not a JPEG, PNG, GIF, WebP or AVIF, so it was not opened');
    const webp = await (deps.decode ?? toThumbnail)(image.body);
    const key = `embeds/${urlHash(pageUrl)}-${createHash('sha256').update(webp).digest('hex').slice(0, 12)}.webp`;
    await (deps.put ?? putObject)(config, key, webp, 'image/webp');
    return publicUrl(config, key);
  } catch (error) {
    notes.push(`${pageUrl} has no picture: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}
