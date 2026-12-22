import { getSchema } from '@tiptap/core';
import type { Extensions } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Link } from '@tiptap/extension-link';
import { Color, FontSize, TextStyle } from '@tiptap/extension-text-style';
import { Highlight } from '@tiptap/extension-highlight';
import { TextAlign } from '@tiptap/extension-text-align';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details';
import { Callout } from './callout';
import { BlogImage } from './blog-image';
import { LinkEmbed } from './link-embed';
import { BlockMath, InlineMath } from '@tiptap/extension-mathematics';
import { katexOptions } from '@/render/katex';
import { dispatchMathClick } from './math-events';
import { TEXT_ALIGNMENTS } from './styling';

/**
 * ⭐ THE SINGLE SOURCE OF THE DOCUMENT SCHEMA.
 *
 * Imported by BOTH the client editor and the server renderer. If those two ever
 * disagree - an extension registered in one and not the other - I get HTML I
 * never saw in the editor, and nothing errors: the node simply renders
 * differently, or vanishes. There is no console warning for a schema mismatch,
 * because from each side's point of view nothing is wrong.
 *
 * So the schema is defined once, here, and neither consumer owns it.
 * tests/editor-extensions.test.ts asserts that no other module builds its own.
 *
 * ⚠️ Images and embeds are still ahead - #112 and Phase 3. Colour, font size,
 * highlight and alignment landed in #121; tables, callouts and details in #122;
 * maths in #123.
 */

export const HEADING_LEVELS = [2, 3, 4] as const;

/**
 * ⚠️ No h1. The post title is the page's h1, and a second one in the body makes
 * the document outline ambiguous for screen readers and for Google. The editor
 * offering it would mean fixing it at render time instead, which is worse.
 */
/**
 * ⛔ `inclusive: false` is the whole reason Link is configured out here rather
 * than inside StarterKit, which does not expose it.
 *
 * An inclusive mark extends to text typed at its boundary. That is right for
 * bold - I want to keep typing in bold - and wrong for a link, where the
 * boundary is the entire point. With the default, applying a link from the
 * toolbar and continuing to type swallowed everything after it:
 *
 *     <p>click <a href="…">here plain text after</a></p>
 *
 * ⚠️ Autolink was never affected, which is why this took a real report to find.
 * Typing a bare URL ends the link at the space correctly; only the toolbar path
 * bled. My first probe used autolink, showed no bug, and I nearly recorded it
 * as working. Issue #67.
 */
const BlogLink = Link.extend({ inclusive: false }).configure({
  // ⛔ Anything not in this list - javascript:, data:, vbscript: - is dropped
  // rather than rendered. publish.ts re-checks it (issue #36); this is the copy
  // that stops me pasting one into the editor at all.
  protocols: ['http', 'https', 'mailto'],
  autolink: true,
  // A click inside the editor should place the cursor, not navigate away
  // mid-sentence.
  openOnClick: false,
  HTMLAttributes: {
    rel: 'noopener noreferrer nofollow ugc',
  },
});

export const editorExtensions: Extensions = [
  StarterKit.configure({
    heading: { levels: [...HEADING_LEVELS] },
    // ⚠️ Off here, on as BlogLink below. Leaving both would register the mark
    // twice, and Tiptap resolves that by silently keeping one.
    link: false,
  }),
  BlogLink,
  /**
   * ⛔ TextStyle is the carrier mark; Color and FontSize write onto it. Without
   * it registered they have nothing to attach to and produce no output at all -
   * silently, which is the failure mode this file exists to prevent.
   */
  TextStyle,
  Color,
  FontSize,
  // ⭐ multicolor, per §2.4. Without it every highlight is the same yellow and
  // the `color` attribute is dropped on parse.
  Highlight.configure({ multicolor: true }),
  TextAlign.configure({
    // ⚠️ Only block types that can meaningfully be aligned. Applying text-align
    // to a code block or a list item produces output I never intended.
    types: ['heading', 'paragraph'],
    alignments: [...TEXT_ALIGNMENTS],
  }),
  /**
   * ⭐ #122. Tables come as four nodes; registering Table alone gives a schema
   * that can describe a table it cannot contain a row of.
   *
   * ⚠️ resizable is OFF. Column widths would be inline styles on every cell,
   * which §2.4 step 6 exists to eliminate - and a width is not a finite palette,
   * so there is no class to map it to.
   */
  Table.configure({ resizable: false }),
  TableRow,
  TableHeader,
  TableCell,
  /**
   * ⭐ Details is three nodes too: the wrapper, its summary and its content.
   * It renders <details>/<summary>, so it works with JavaScript off.
   */
  Details,
  DetailsSummary,
  DetailsContent,
  Callout,
  /**
   * ⭐ #112. Images. ⛔ Its `src` is constrained to the media host by publish.ts,
   * and that is a PRIVACY decision before a security one: an image node whose
   * src can be any URL puts a third-party request in a reader's browser, which
   * is what the privacy policy will claim does not happen and what guard 3
   * checks in Phase 3.
   *
   * ⚠️ Registering it here means the SERVER renderer knows it too. Without that,
   * `Node.fromJSON` throws on a document the editor itself produced.
   */
  BlogImage,
  /**
   * ⭐ #245. A link as a card, or YouTube as a player — the url only; publish
   * fetches the rest through the SSRF guard. Registered here so the server's
   * fromJSON knows it, as for images.
   */
  LinkEmbed,
  /**
   * ⭐ #123. Two nodes: inline maths inside a sentence, and display maths on its
   * own line. Registering only one means the other is an unknown node and
   * fromJSON throws on a document the editor itself produced.
   *
   * ⛔ THE EXTENSIONS RENDER TOO, and a comment here used to deny it.
   *
   * It said "the extensions carry the LATEX, not the rendering. KaTeX runs in
   * the publish pipeline". Only the second half is true. Both nodes have a node
   * view that calls `katex.render()` in the browser, and
   * `node_modules_katex_dist_katex_mjs_*.js` is in the admin bundle because of
   * it. What ADR-0001 and Part 10 actually rule out is KaTeX on a READER's
   * request path, and that is still true - this runs behind a session, in the
   * editor, on a page no reader ever loads.
   *
   * ⚠️ The false version is what stopped me looking here when `x^2` rendered as
   * `x2x^2x2` (#143). Given no options, the node view fell back to KaTeX's
   * default `htmlAndMathml`, which emits both representations and relies on
   * `katex.css` to hide one - and this project loads no KaTeX stylesheet.
   *
   * ⭐ So they are configured with the SAME options the publisher uses. What I
   * see in the editor and what gets stored are then the same rendering, by
   * construction rather than by my checking.
   */
  /**
   * ⭐ #146. `onClick` is what makes a formula editable in place. Without it,
   * changing one meant deleting it and retyping - both nodes are atoms, so a
   * backspace takes the whole thing and there is no way in.
   *
   * ⛔ It dispatches a DOM EVENT rather than calling into React. This module is
   * imported by the server renderer, and a callback closing over component state
   * would make the two consumers different - the one thing this file exists to
   * prevent. See math-events.ts.
   */
  InlineMath.configure({
    katexOptions: katexOptions(false),
    onClick: (node, pos) =>
      dispatchMathClick({ kind: 'inlineMath', latex: String(node.attrs.latex ?? ''), pos }),
  }),
  BlockMath.configure({
    katexOptions: katexOptions(true),
    onClick: (node, pos) =>
      dispatchMathClick({ kind: 'blockMath', latex: String(node.attrs.latex ?? ''), pos }),
  }),
];

/**
 * The ProseMirror schema built from exactly those extensions.
 *
 * ⭐ This is what makes `Node.fromJSON(schema, doc)` the real sanitiser in
 * publish.ts: an unknown node or mark makes it THROW rather than be quietly
 * stripped. Rejection beats filtering, because filtering has a bypass and
 * throwing does not - and it only works if the schema is this exact one.
 */
export const editorSchema = getSchema(editorExtensions);

export const nodeNames = (): string[] => Object.keys(editorSchema.nodes).sort();
export const markNames = (): string[] => Object.keys(editorSchema.marks).sort();

/**
 * The configured options, read back off the extensions rather than re-declared.
 *
 * ⛔ Re-declaring them in a test would assert that two copies of a constant are
 * equal, which is true no matter what the editor is actually configured with.
 * Reading them back is what makes the assertion mean something.
 */
export function headingOptions(): { levels: number[] } {
  return (editorExtensions[0] as unknown as { options: { heading: { levels: number[] } } }).options
    .heading;
}

export interface LinkOptions {
  protocols: string[];
  autolink: boolean;
  openOnClick: boolean;
  HTMLAttributes: Record<string, string>;
}

export function linkOptions(): LinkOptions {
  return (BlogLink as unknown as { options: LinkOptions }).options;
}

/**
 * ⭐ False is the fix for #67. A link must not swallow what is typed after it.
 *
 * ⛔ Read off the BUILT SCHEMA, not off the extension object. The schema is what
 * ProseMirror actually uses; the extension is only an instruction for building
 * it. I wrote this the other way first, then registered `link` twice on purpose
 * to see the assertion fail - and it did not, because it was reading the
 * instruction rather than the result. They happened to agree, which is exactly
 * the case where a test teaches you nothing.
 */
export function linkIsInclusive(): boolean {
  return editorSchema.marks.link?.spec.inclusive !== false;
}

/**
 * ⚠️ StarterKit must have Link switched off, because BlogLink replaces it.
 * Registering both makes Tiptap warn "Duplicate extension names found" and pick
 * one - today it picks ours, which means the bug would come back the day that
 * resolution order changes, with no test noticing.
 */
export function starterKitLinkIsDisabled(): boolean {
  const options = (editorExtensions[0] as unknown as { options: { link?: unknown } }).options;
  return options.link === false;
}

/**
 * The KaTeX options each maths node is ACTUALLY configured with (#143).
 *
 * ⛔ Read back off the extension, looked up BY NAME, never by its index in the
 * array. An index silently starts reading a different extension the day one is
 * inserted above it, and the assertion would keep passing about the wrong thing.
 *
 * ⚠️ This is the same lesson as `linkIsInclusive()` below, one level along: that
 * one had to move from the extension to the built schema because it was reading
 * an instruction rather than a result. Here the node view genuinely reads
 * `this.options.katexOptions`, so the options object IS the result - but the
 * test that matters is the one that renders with them, not the one that compares
 * them.
 */
export function mathKatexOptions(name: 'inlineMath' | 'blockMath'): unknown {
  const extension = editorExtensions.find((e) => e.name === name);
  if (!extension) throw new Error(`${name} is not registered`);
  return (extension as unknown as { options: { katexOptions?: unknown } }).options.katexOptions;
}
