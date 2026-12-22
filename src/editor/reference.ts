import { SITE } from '@/site';
import { editorSchema } from './extensions';
import { HINTABLE_FEATURES } from './unsupported';

/**
 * ⭐ What the editor can do, derived from the SCHEMA rather than written out.
 *
 * ⛔ A hand-written list is a list that goes stale. Phase 2 adds tables,
 * highlight, colour, alignment and maths; the day one of those lands, a
 * hand-written reference silently starts lying about what is available, and
 * there is nothing to notice it.
 *
 * So the entries are keyed by schema name, and a test asserts EVERY node and
 * mark in the schema has one. Adding an extension without documenting it fails
 * the suite.
 */

export interface ReferenceEntry {
  label: string;
  /** How to get it while typing. Null when there is no shortcut. */
  shortcut: string | null;
  /**
   * ⭐ #147. A scrap of html showing what the thing LOOKS like.
   *
   * ⛔ Rendered inside the same `.prose` container the editor canvas uses, so it
   * is styled by exactly the rules the canvas is styled by. A reference that
   * drew its examples some other way would show me an effect the editor does not
   * produce, which is worse than showing nothing.
   *
   * ⚠️ And a test parses every one of these through the editor's own schema and
   * asserts the node or mark it claims to demonstrate actually comes out. An
   * example is a promise about the editor; this is what keeps it honest.
   */
  example?: string;
}

/**
 * ⚠️ Keyed by schema name. Not every schema name is worth showing - `doc` and
 * `text` are structural - so they are listed here with a null label and
 * filtered out, rather than being absent, which would make "every name has an
 * entry" impossible to assert.
 */
const ENTRIES: Record<string, ReferenceEntry | null> = {
  doc: null,
  text: null,
  paragraph: null,

  heading: { label: 'Heading', shortcut: '## then a space', example: '<h2>A heading</h2>' },
  bulletList: { label: 'Bullet list', shortcut: '- then a space', example: '<ul><li>one</li><li>two</li></ul>' },
  orderedList: { label: 'Numbered list', shortcut: '1. then a space', example: '<ol><li>one</li><li>two</li></ol>' },
  listItem: null,
  blockquote: { label: 'Quote', shortcut: '> then a space', example: '<blockquote><p>Someone said this.</p></blockquote>' },
  codeBlock: { label: 'Code block', shortcut: '``` or ```python', example: '<pre><code>print("hello")</code></pre>' },
  horizontalRule: { label: 'Divider', shortcut: '--- then Enter', example: '<hr>' },
  hardBreak: { label: 'Line break', shortcut: 'Shift + Enter', example: '<p>one line<br>the next</p>' },

  bold: { label: 'Bold', shortcut: '**text** or Ctrl + B', example: '<p><strong>bold</strong></p>' },
  italic: { label: 'Italic', shortcut: '*text* or Ctrl + I', example: '<p><em>italic</em></p>' },
  strike: { label: 'Strikethrough', shortcut: '~~text~~', example: '<p><s>struck out</s></p>' },
  underline: { label: 'Underline', shortcut: 'Ctrl + U', example: '<p><u>underlined</u></p>' },
  code: { label: 'Inline code', shortcut: '`text`', example: '<p>a <code>value</code> inline</p>' },
  link: { label: 'Link', shortcut: 'paste a URL, or the toolbar', example: '<p><a href="https://example.com">a link</a></p>' },

  /**
   * ⭐ #121. The staleness test fired the moment these were registered, which
   * is exactly what it was written for - the comment above predicted this day.
   *
   * ⚠️ No typing shortcut for any of them: they are toolbar-only, and saying
   * "the toolbar" is more honest than inventing a markdown-ish sequence that
   * does not work. "I typed it and nothing happened" is the failure #69 is
   * about.
   */
  highlight: { label: 'Highlight', shortcut: 'the toolbar - five swatches, or the wheel for any colour', example: '<p><mark data-color="#fef08a" style="background-color: #fef08a">highlighted</mark></p>' },
  textStyle: { label: 'Text size and colour', shortcut: 'the toolbar - swatches, a colour wheel, and any size from 0.5 to 4 rem', example: '<p><span style="color: #1d4ed8">coloured</span> and <span style="font-size: 1.25rem">larger</span></p>' },

  /**
   * ⭐ #122. The staleness test fired again - third time it has earned itself.
   *
   * ⚠️ Only the things I would look for are shown. A table's rows, cells and
   * headers are structure: listing "Table row" in a formatting reference tells
   * me nothing I can act on.
   */
  blogImage: {
    label: 'Image',
    shortcut: 'the toolbar, or drop a file in',
    example:
      `<figure data-type="blogImage" data-size="full" class="blogimage blogimage-full"><img src="https://${SITE.mediaHost}/example.webp" alt="" width="400" height="260"><figcaption>A caption</figcaption></figure>`,
  },
  /** ⭐ #245. Shown in the editor as the url; the card is made at publish. */
  linkEmbed: {
    label: 'Link card or YouTube video',
    shortcut: 'paste a link on its own empty line, or the toolbar',
    example:
      '<figure data-type="linkEmbed" data-url="https://example.org/" class="embed-editor"><span class="embed-editor-label">Embed</span><span class="embed-editor-url">https://example.org/</span></figure>',
  },
  callout: { label: 'Callout', shortcut: 'the toolbar - note, warning, danger', example: '<aside data-kind="warning" class="callout callout-warning"><p>Mind this bit.</p></aside>' },
  details: { label: 'Collapsible section', shortcut: 'the toolbar', example: '<details open><summary>Summary</summary><div data-type="detailsContent"><p>Hidden until opened.</p></div></details>' },
  detailsSummary: null,
  detailsContent: null,
  table: { label: 'Table', shortcut: 'the toolbar', example: '<table><tbody><tr><th><p>a</p></th><th><p>b</p></th></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></tbody></table>' },
  /**
   * ⭐ #123. ⚠️ `$$…$$`, not `$…$` - Tiptap's input rule uses double dollars,
   * and single ones stay literal text. Saying the wrong one here would recreate
   * #69 exactly: input that looks supported and silently is not.
   *
   * ⛔ #146. This said "the toolbar" for a block, and the block input rule has
   * existed all along: THREE dollars, at the start of a line. I asked for the
   * markdown-style syntax, was told it was not there, and it was - by the one
   * document whose job is saying what exists.
   *
   * ⚠️ A reference that is merely non-empty is not a reference. A test drives
   * both of these strings as typing and asserts a maths node comes out.
   */
  inlineMath: {
    label: 'Maths, inline',
    // ⚠️ `\alpha` rather than `x^2`, so the shortcut itself shows that commands exist.
    shortcut: '$$\\alpha$$',
    example: '<p>a formula <span data-type="inline-math" data-latex="x^2"></span> mid-sentence</p>',
  },
  blockMath: {
    label: 'Maths block',
    shortcut: '$$$\\sum_{i=1}^{n} a_i$$$',
    example: '<div data-type="block-math" data-latex="x^2 + y^2"></div>',
  },
  tableRow: null,
  tableCell: null,
  tableHeader: null,
};

export function schemaNames(): string[] {
  return [...Object.keys(editorSchema.nodes), ...Object.keys(editorSchema.marks)].sort();
}

/** Only the entries worth showing, in schema order. */
/**
 * ⭐ #231. A CRIB SHEET FOR MATHS, and it is not keyed by schema name.
 *
 * ⛔ The list above answers "what can the editor do". This answers a different question —
 * "how do I write a formula" — and the schema cannot supply it, because `inlineMath` is
 * ONE node whose content is an entire language.
 *
 * ⛔ THE FINDING THAT CAUSED THIS. I asked, after two days of using the editor: *"for
 * math, how do I type the symbol like alpha?"* It worked all along — `$$\alpha$$` — and the
 * reference's only two maths examples were `x^2` and `x^2 + y^2`. ⚠️ Which is the worst
 * possible example, because `x^2` is the one formula you can write without knowing any
 * LaTeX at all: it teaches nothing and implies there is nothing to learn.
 *
 * ⭐ This is #146 in a new place, and #146's own note says it: *the document whose job is
 * saying what exists was the thing telling me it did not.*
 *
 * ⚠️ Not a complete LaTeX reference and not trying to be. Enough that the pattern — a
 * backslash, then a name — is obvious and the rest can be guessed or looked up.
 */
export interface MathsCrib {
  /** What it is, in my words. */
  label: string;
  /** The LaTeX, exactly as typed between the dollars. */
  latex: string;
}

export const MATHS_CRIB: readonly MathsCrib[] = [
  { label: 'Greek letter', latex: '\\alpha' },
  { label: 'Capital Greek', latex: '\\Omega' },
  { label: 'Subscript', latex: 'x_1' },
  { label: 'Superscript', latex: 'x^2' },
  { label: 'Both', latex: 'x_i^2' },
  { label: 'Fraction', latex: '\\frac{a}{b}' },
  { label: 'Square root', latex: '\\sqrt{x}' },
  { label: 'Sum', latex: '\\sum_{i=1}^{n} a_i' },
  { label: 'Integral', latex: '\\int_0^1 f(x)\\,dx' },
  { label: 'Times, not an x', latex: 'a \\times b' },
  { label: 'Not equal', latex: 'a \\neq b' },
  { label: 'Less than or equal', latex: 'a \\leq b' },
  { label: 'Infinity', latex: '\\infty' },
  { label: 'Arrow', latex: 'a \\to b' },
];

export function referenceEntries(): (ReferenceEntry & { name: string })[] {
  return schemaNames()
    .map((name) => {
      const entry = ENTRIES[name];
      return entry ? { name, ...entry } : null;
    })
    .filter((entry): entry is ReferenceEntry & { name: string } => entry !== null);
}

/** ⛔ Schema names with no entry at all. Must always be empty - see the test. */
export function undocumentedNames(): string[] {
  return schemaNames().filter((name) => !(name in ENTRIES));
}

/**
 * ⚠️ Said out loud, because "I typed it and nothing happened" is the failure
 * this whole issue is about. Absence needs to be as visible as presence.
 */
export const NOT_YET = HINTABLE_FEATURES;
