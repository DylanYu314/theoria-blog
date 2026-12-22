import { Node as PMNode } from '@tiptap/pm/model';
import { renderToHTMLString } from '@tiptap/static-renderer';
import { z } from 'zod';
import { editorExtensions, editorSchema, HEADING_LEVELS } from '@/editor/extensions';
import { TEXT_ALIGNMENTS } from '@/editor/styling';
import {
  isPaletteColour,
  isPaletteSize,
  palettesUsedIn,
  MAX_FONT_REM,
  MIN_FONT_REM,
} from './palette';
import type { PaletteValue } from './palette';
import { CALLOUT_KINDS } from '@/editor/callout';
import { renderMath } from './katex';
/**
 * ⭐ Re-exported, not reimplemented. They moved to a leaf module so the editor
 * can import them without pulling Shiki and KaTeX into the browser bundle - see
 * src/render/text.ts. Every existing importer keeps working.
 */
export { countWords, extractPlainText, readingSeconds, WORDS_PER_MINUTE } from './text';
import { countCharacters, countWords, extractPlainText, readingSeconds } from './text';
import { containsCjk } from '@/search/cjk';
import { IMAGE_SIZES, IMAGE_ALIGNMENTS, DEFAULT_IMAGE_ALIGN } from '@/editor/blog-image';
import { imageClasses, imageSizes, isImageScale, MAX_IMAGE_SCALE, MIN_IMAGE_SCALE } from '@/editor/image-width';
import { variantSrcset } from '@/media/variants';
import { isMediaUrl } from '@/media/host';
import { CSS_VARIABLE_THEME, getHighlighter, isHighlightLanguage } from './shiki';
import { inlineStyleToClass } from './inline-style';
import { sanitizeHtml } from './sanitize';
import type { EmbedView } from '@/embeds/resolve';

/**
 * ⭐ THE SECURITY BOUNDARY. Everything a reader's browser executes comes out of
 * this function, and it runs ONCE per publish - never per request.
 *
 * doc_json → { html, plainText, tocJson, wordCount }
 *
 * The order of the steps matters and each one is a different kind of defence:
 *
 *   1. size gate      cheap, BEFORE parsing - a hostile document must not be
 *                     parsed in order to discover it was too big
 *   2. fromJSON       rejects unknown node and mark TYPES, by throwing
 *   3. check()        rejects impossible STRUCTURE. ⛔ Not the same as 2 - see
 *                     tests/editor-extensions.test.ts. fromJSON accepts a
 *                     listItem directly under doc
 *   4. Zod attrs      rejects values the schema happily allows, such as a
 *                     level-1 heading or a javascript: href
 *   5. render         Shiki for code, via the shared extension list
 *   6. style → class  so the public CSP can drop 'unsafe-inline'
 *   7. DOMPurify      belt and braces behind all of the above
 *   8. extract        plainText, tocJson, wordCount
 *
 * ⛔ Rejection, never filtering. Filtering has a bypass; throwing does not.
 */

export type RejectionReason =
  | 'too-large'
  | 'too-many-nodes'
  | 'too-deep'
  | 'not-a-document'
  | 'unknown-type'
  | 'invalid-structure'
  | 'invalid-attribute';

export class PublishRejected extends Error {
  constructor(
    readonly reason: RejectionReason,
    message: string,
  ) {
    super(message);
    this.name = 'PublishRejected';
  }
}

// ---------------------------------------------------------------------------
// 1. The size gate
// ---------------------------------------------------------------------------

export const LIMITS = {
  /** 2 MB of JSON. A long post with no images is a few tens of KB. */
  bytes: 2 * 1024 * 1024,
  nodes: 20_000,
  depth: 20,
} as const;

/**
 * ⚠️ Walks the RAW JSON, deliberately - before ProseMirror sees it. Measuring
 * after parsing would mean the expensive step is the one a hostile document
 * gets for free.
 */
export function assertWithinLimits(json: unknown): void {
  const serialised = JSON.stringify(json);
  const bytes = Buffer.byteLength(serialised ?? '', 'utf8');
  if (bytes > LIMITS.bytes) {
    throw new PublishRejected('too-large', `document is ${bytes} bytes, limit ${LIMITS.bytes}`);
  }

  let nodes = 0;
  let deepest = 0;

  const walk = (value: unknown, depth: number): void => {
    if (depth > deepest) deepest = depth;
    if (depth > LIMITS.depth) {
      throw new PublishRejected('too-deep', `document nests deeper than ${LIMITS.depth}`);
    }
    if (!value || typeof value !== 'object') return;

    nodes += 1;
    if (nodes > LIMITS.nodes) {
      throw new PublishRejected('too-many-nodes', `document has more than ${LIMITS.nodes} nodes`);
    }

    const content = (value as { content?: unknown }).content;
    if (Array.isArray(content)) for (const child of content) walk(child, depth + 1);
  };

  walk(json, 1);
}

// ---------------------------------------------------------------------------
// 2 + 3. The schema is the sanitiser - both halves of it
// ---------------------------------------------------------------------------

export function parseDocument(json: unknown): PMNode {
  if (!json || typeof json !== 'object' || (json as { type?: string }).type !== 'doc') {
    throw new PublishRejected('not-a-document', 'top-level node must be a doc');
  }

  let node: PMNode;
  try {
    node = PMNode.fromJSON(editorSchema, json);
  } catch (error) {
    throw new PublishRejected('unknown-type', messageOf(error));
  }

  try {
    // ⛔ NOT redundant. fromJSON validates types; this validates structure.
    node.check();
  } catch (error) {
    throw new PublishRejected('invalid-structure', messageOf(error));
  }

  return node;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// ---------------------------------------------------------------------------
// 4. Attribute validation
// ---------------------------------------------------------------------------

/**
 * ⛔ Relative, anchor, mailto and http(s) only. Everything else - javascript:,
 * data:, vbscript:, file: - is rejected.
 *
 * ⚠️ This is the SECOND place the protocol list appears; the editor config is
 * the first. That is not duplication to remove: the editor config never sees a
 * doc_json posted straight at the publish endpoint, and this one never sees a
 * paste. Each covers a route the other cannot.
 */
export const SAFE_HREF = /^(?:https?:\/\/|mailto:|\/|#)/i;

/**
 * ⭐ #121 constrained colours to a FIXED PALETTE, because a class could only
 * exist for a colour I had written down. ⛔ #149 and ADR-0003 removed that
 * constraint without touching the CSP: the class is derived from the value and
 * the rule is generated into palette.css at publish, so a well-formed
 * `#a3b7c1` is now both valid and renderable.
 *
 * ⛔ The SHAPE is still enforced here, and it is the whole of the check. A value
 * that would produce no class must not reach the page carrying a style
 * attribute, so publish rejects it rather than rendering something unstyled.
 *
 * ⚠️ `.nullish()` throughout, because a mark that was never given the attribute
 * arrives as null rather than absent - the same reason the walk runs over the
 * PARSED document.
 */
const paletteColour = z
  .string()
  .max(24)
  .transform((v) => v.trim().toLowerCase())
  .refine(isPaletteColour, { message: 'must be a six-digit hex or rgb() colour' });

const paletteSize = z
  .string()
  .max(12)
  .transform((v) => v.trim().toLowerCase())
  .refine(isPaletteSize, {
    message: `must be a rem size between ${MIN_FONT_REM} and ${MAX_FONT_REM}`,
  });

/**
 * ⛔ #191. An EMPTY string means "not set", and a paste produces one on every
 * styled span. Tiptap reads the raw `style` text first and falls back to
 * `element.style.fontSize` — which is `""`, not null, for a property the span does
 * not have (measured in Chrome 149). So a span carrying only a colour arrives with
 * `fontSize: ""`, and the whole post refused to publish over a size nobody set.
 *
 * ⚠️ Safe to treat as absent because the renderer already does: Tiptap's
 * renderHTML skips a falsy value, so `""` never becomes a `style` declaration.
 */
const unset = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? null : value;
const optionalColour = z.preprocess(unset, paletteColour.nullish());
const optionalSize = z.preprocess(unset, paletteSize.nullish());

const attributeSchemas: Record<string, z.ZodType> = {
  heading: z
    .object({
      level: z.union(HEADING_LEVELS.map((l) => z.literal(l))),
      textAlign: z.enum(TEXT_ALIGNMENTS).nullish(),
    })
    .loose(),
  paragraph: z.object({ textAlign: z.enum(TEXT_ALIGNMENTS).nullish() }).loose(),
  codeBlock: z.object({ language: z.string().max(30).nullish() }).loose(),
  link: z.object({ href: z.string().max(2048).regex(SAFE_HREF) }).loose(),
  textStyle: z
    .object({
      color: optionalColour,
      fontSize: optionalSize,
    })
    .loose(),
  highlight: z.object({ color: optionalColour }).loose(),
  /**
   * ⭐ #122. A fixed set of kinds, for the same reason the #121 palettes are
   * finite: the class has to be one the stylesheet knows. An arbitrary kind
   * would render `callout-whatever` with no rule behind it - which looks
   * exactly like a plain block, and every test would still pass.
   */
  callout: z.object({ kind: z.enum(CALLOUT_KINDS) }).loose(),
  /**
   * ⚠️ #123. A bound on the expression, for the same reason the document has a
   * size gate: KaTeX is a parser, and an adversarial expression is a way to
   * spend CPU at publish. 2000 characters is far more than any formula I will
   * write and far less than a denial of service.
   */
  /**
   * ⛔ #112. THE `src` MUST BE ON THE MEDIA HOST, and this is where that is
   * enforced — by REJECTION, not by rewriting.
   *
   * An image whose src can be any URL puts a third-party request in a reader's
   * browser, which is what the privacy policy will claim does not happen and
   * what guard 3 checks in Phase 3. A silently rewritten src would be worse
   * still: a post that says something I did not write.
   *
   * ⚠️ The host comes from MEDIA_R2_PUBLIC_HOST, so it cannot drift from the
   * bucket the uploads actually go to. A hard-coded hostname here and a
   * different one in .env.prod is the shape of failure this project keeps
   * finding.
   */
  blogImage: z
    .object({
      src: z.string().max(2048).refine(isMediaUrl, {
        message: 'an image src must be on the media host',
      }),
      alt: z.string().max(500),
      caption: z.string().max(1000),
      width: z.number().int().nonnegative().max(20000),
      height: z.number().int().nonnegative().max(20000),
      blurhash: z.string().max(200),
      size: z.enum(IMAGE_SIZES),
      align: z.enum(IMAGE_ALIGNMENTS),
      /** ⛔ #354. Only a percent post.css has a rule for, or it would silently be full width. */
      scale: z.number().int().min(MIN_IMAGE_SCALE).max(MAX_IMAGE_SCALE).nullable(),
    })
    .loose(),
  /**
   * ⭐ #245. An http(s) url and nothing else — what it LOOKS like is fetched at
   * publish through the SSRF guard, never taken from the document.
   */
  linkEmbed: z
    .object({
      url: z.string().max(2048).refine((url) => /^https?:\/\//i.test(url) && URL.canParse(url), {
        message: 'an embed needs an http(s) url',
      }),
    })
    .loose(),
  inlineMath: z.object({ latex: z.string().max(2000) }).loose(),
  blockMath: z.object({ latex: z.string().max(2000) }).loose(),
};

/**
 * ⭐ Walks the PARSED document, not the JSON, so it sees the attributes
 * ProseMirror actually produced - including defaults the JSON never mentioned.
 * A level-1 heading arrives here as `{ level: 1 }` whether or not it was
 * written down, which is exactly the case that makes this step necessary.
 */
export function assertAttributesValid(doc: PMNode): void {
  const check = (name: string, attrs: Record<string, unknown>) => {
    const schema = attributeSchemas[name];
    if (!schema) return;
    const result = schema.safeParse(attrs);
    if (!result.success) {
      throw new PublishRejected(
        'invalid-attribute',
        `${name}: ${result.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
      );
    }
  };

  doc.descendants((node) => {
    check(node.type.name, node.attrs);
    for (const mark of node.marks) check(mark.type.name, mark.attrs);
    return true;
  });
}

// ---------------------------------------------------------------------------
// 8. Extraction
// ---------------------------------------------------------------------------

export interface TocEntry {
  id: string;
  level: number;
  text: string;
}

/** Lower-case, dashes, no punctuation. CJK is kept as-is - it is meaningful. */
export function slugify(text: string): string {
  const base = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{Letter}\p{Number}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 80);
  return base || 'section';
}

export function extractToc(doc: PMNode): TocEntry[] {
  const entries: TocEntry[] = [];
  const seen = new Map<string, number>();

  doc.descendants((node) => {
    if (node.type.name !== 'heading') return true;
    const text = node.textContent.trim();
    const base = slugify(text);

    // ⚠️ Deduped. Two sections called "Why" would otherwise share an anchor and
    // every link to the second would land on the first - a bug nobody reports
    // because the page does scroll somewhere.
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);

    entries.push({
      id: count === 0 ? base : `${base}-${count + 1}`,
      level: node.attrs.level as number,
      text,
    });
    return true;
  });

  return entries;
}




// ---------------------------------------------------------------------------
// 5 + 6 + 7. Render
// ---------------------------------------------------------------------------

export interface RenderedPost {
  html: string;
  plainText: string;
  tocJson: TocEntry[];
  wordCount: number;
  readingSeconds: number;
  /**
   * ⭐ #149. The colours and sizes this post's FINAL html actually carries, so
   * publishing can add them to the generated palette.
   *
   * ⛔ Read off the sanitised output, not collected while rendering. A class the
   * sanitiser removed must not be recorded as covered — that is the `lang` and
   * `colspan` failure, where a value was on the allowlist and being stripped
   * from every page for weeks.
   */
  palette: PaletteValue[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * The single entry point. Async only because Shiki's grammars load once per
 * process; everything after that is synchronous.
 */
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export function renderEmbed(url: string, view: EmbedView | undefined): string {
  const href = escapeHtml(url);
  if (!view || view.url !== url) {
    return `<p class="embed-fallback"><a href="${href}">${href}</a></p>`;
  }
  const thumb =
    view.thumbnailUrl && isMediaUrl(view.thumbnailUrl)
      ? `<img class="embed-thumb" src="${escapeHtml(view.thumbnailUrl)}" alt="" loading="lazy" decoding="async">`
      : '';
  if (view.kind === 'youtube' && view.videoId && VIDEO_ID.test(view.videoId)) {
    const title = view.title ? escapeHtml(view.title) : 'this video';
    return (
      `<figure data-type="linkEmbed" class="embed embed-youtube" data-video="${view.videoId}">` +
      `<a class="embed-play" href="https://www.youtube.com/watch?v=${view.videoId}">${thumb}` +
      `<span class="embed-title">▶ ${title}</span></a></figure>`
    );
  }
  let host = '';
  try {
    host = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    host = '';
  }
  return (
    `<figure data-type="linkEmbed" class="embed embed-link"><a class="embed-card" href="${href}">${thumb}` +
    `<span class="embed-text"><span class="embed-title">${escapeHtml(view.title ?? url)}</span>` +
    (view.description ? `<span class="embed-desc">${escapeHtml(view.description)}</span>` : '') +
    `<span class="embed-site">${escapeHtml(view.siteName ?? host)}</span></span></a></figure>`
  );
}

export interface RenderOptions {
  /** ⭐ #245. What each embed url resolved to at publish. A url missing here is a plain link. */
  embeds?: ReadonlyMap<string, EmbedView>;
}

export async function renderPost(json: unknown, options: RenderOptions = {}): Promise<RenderedPost> {
  assertWithinLimits(json);
  const doc = parseDocument(json);
  assertAttributesValid(doc);

  const highlighter = await getHighlighter();
  const toc = extractToc(doc);
  const headingIds = toc.map((entry) => entry.id);
  let headingIndex = 0;

  const rendered = renderToHTMLString({
    extensions: editorExtensions,
    content: doc,
    options: {
      nodeMapping: {
        /**
         * ⚠️ Shiki, not the default `<pre><code>`. An unknown language renders
         * as escaped plain text rather than throwing - a code block losing its
         * colours is a cosmetic problem, and refusing to publish over it is not.
         */
        codeBlock: ({ node }) => {
          const code = node.textContent ?? '';
          const language = node.attrs?.language;
          if (!isHighlightLanguage(language)) {
            return `<pre><code>${escapeHtml(code)}</code></pre>`;
          }
          return highlighter.codeToHtml(code, { lang: language, theme: CSS_VARIABLE_THEME });
        },

        /**
         * ⭐ #123. Maths is rendered HERE, at publish, exactly like code goes
         * through Shiki above - not in a node view, which would put KaTeX on
         * the request path that ADR-0001 and Part 10 both keep it off.
         *
         * ⛔ MathML output: KaTeX's HTML carries computed inline styles that
         * cannot become classes, so they would be stripped and the maths would
         * render misaligned rather than failing loudly. See render/katex.ts.
         */
        /**
         * ⭐ #112. The reader's markup, which is NOT the editor's markup.
         *
         * ⛔ `srcset` across the variants from #111 and explicit width/height so
         * the browser reserves the box — an image without them is layout shift
         * on every page, which is a Core Web Vitals failure a reader feels and
         * no test notices.
         *
         * ⚠️ The blurhash rides as a data attribute rather than a background
         * image: a `style` attribute would be stripped by the sanitiser, and
         * §2.4 step 6 exists precisely so no inline style survives.
         */
        blogImage: ({ node }) => {
          const attrs = node.attrs ?? {};
          const src = String(attrs.src ?? '');
          const width = Number(attrs.width ?? 0);
          const height = Number(attrs.height ?? 0);
          const size = String(attrs.size ?? 'full');
          const align = String(attrs.align ?? DEFAULT_IMAGE_ALIGN);
          const scale = isImageScale(attrs.scale) ? attrs.scale : null;
          const caption = String(attrs.caption ?? '');

          const srcset = variantSrcset(src, width);
          const figcaption = caption
            ? `<figcaption>${escapeHtml(caption)}</figcaption>`
            : '';

          return (
            `<figure data-type="blogImage" data-size="${escapeHtml(size)}"` +
            ` data-align="${escapeHtml(align)}"` +
            (scale === null ? '' : ` data-scale="${scale}"`) +
            ` data-blurhash="${escapeHtml(String(attrs.blurhash ?? ''))}"` +
            ` class="${escapeHtml(imageClasses({ size, align, scale }))}">` +
            `<img src="${escapeHtml(src)}"` +
            (srcset ? ` srcset="${escapeHtml(srcset)}" sizes="${imageSizes({ size, scale })}"` : '') +
            ` alt="${escapeHtml(String(attrs.alt ?? ''))}"` +
            (width ? ` width="${width}"` : '') +
            (height ? ` height="${height}"` : '') +
            ` loading="lazy" decoding="async">` +
            figcaption +
            `</figure>`
          );
        },

        /**
         * ⭐ #245. A card, a YouTube facade, or — when nothing was fetched — a plain
         * link. ⛔ Every piece of text came from a stranger's page and is escaped
         * here; a thumbnail not on the media host is dropped rather than shown.
         */
        linkEmbed: ({ node }) => renderEmbed(String(node.attrs?.url ?? ''), options.embeds?.get(String(node.attrs?.url ?? ''))),

        inlineMath: ({ node }) => renderMath(String(node.attrs?.latex ?? ''), false).html,
        blockMath: ({ node }) => renderMath(String(node.attrs?.latex ?? ''), true).html,

        /** Headings carry the TOC's anchor, so the two cannot disagree. */
        heading: ({ node, children }) => {
          const level = (node.attrs?.level as number) ?? HEADING_LEVELS[0];
          const id = headingIds[headingIndex++] ?? 'section';
          const inner = Array.isArray(children) ? children.join('') : (children ?? '');
          return `<h${level} id="${escapeHtml(id)}">${inner}</h${level}>`;
        },
      },
    },
  });

  // ⛔ Order matters: convert styles to classes FIRST, then sanitise. Sanitising
  // first would strip the style attributes and lose the colours entirely.
  const html = sanitizeHtml(inlineStyleToClass(rendered));

  const plainText = extractPlainText(doc);
  const wordCount = countWords(plainText);

  return {
    html,
    plainText,
    tocJson: toc,
    wordCount,
    readingSeconds: readingSeconds(wordCount, countCharacters(plainText)),
    palette: palettesUsedIn(html),
  };
}

export { containsCjk };
