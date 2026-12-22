import MarkdownIt from 'markdown-it';
import type StateCore from 'markdown-it/lib/rules_core/state_core.mjs';
import type StateInline from 'markdown-it/lib/rules_inline/state_inline.mjs';
import type StateBlock from 'markdown-it/lib/rules_block/state_block.mjs';
import { MarkdownSerializer, defaultMarkdownSerializer } from 'prosemirror-markdown';
import type { Node as PMNode } from '@tiptap/pm/model';
import { isMediaUrl } from '@/media/host';
import { embeddableUrl } from './link-embed';

/**
 * ⭐ #246, §2.4. Markdown in and out — so my writing is never only in this database.
 *
 * IMPORT is markdown → HTML (markdown-it) → the EDITOR's own parser, the same one a
 * paste goes through. ⛔ So nothing new can get in: an element or attribute the
 * schema does not know is dropped by the schema, exactly as when I paste it, and
 * publishing then runs its own checks on top.
 *
 * EXPORT is prosemirror-markdown's serializer, extended here for what this editor
 * has and plain markdown does not: callouts (GitHub's `> [!NOTE]`), maths (`$…$`,
 * `$$…$$`), images with captions, link embeds and tables.
 *
 * ⛔ AND IT SAYS WHAT IT DROPPED. Colours, highlights, sizes, underline and
 * alignment have no markdown; a file that looks complete and is not is the worst
 * outcome, so each loss is counted and reported.
 */

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

const CALLOUT_TO_ALERT: Record<string, string> = { note: 'NOTE', warning: 'WARNING', danger: 'CAUTION' };
const ALERT_TO_CALLOUT: Record<string, string> = { NOTE: 'note', TIP: 'note', IMPORTANT: 'note', WARNING: 'warning', CAUTION: 'danger' };

export interface Exported {
  markdown: string;
  /** One sentence per kind of thing markdown cannot hold, with how many. Empty when nothing was lost. */
  dropped: string[];
}

type Losses = Map<string, number>;
const lose = (losses: Losses, what: string) => losses.set(what, (losses.get(what) ?? 0) + 1);

const d = defaultMarkdownSerializer.nodes;
const dm = defaultMarkdownSerializer.marks;

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * ⚠️ `$` is escaped as well as markdown's own characters: two of them in an ordinary
 * sentence would otherwise come back as maths.
 */
const SERIALIZE_OPTIONS = { tightLists: true, escapeExtraCharacters: /\$/g };

function serializer(losses: Losses): MarkdownSerializer {
  const cellText = (cell: PMNode): string => {
    const inner = serializer(losses).serialize(cell, SERIALIZE_OPTIONS).trim();
    if (inner.includes('\n')) lose(losses, 'a line break inside a table cell (joined into one line)');
    return inner.replace(/\n+/g, ' ').replace(/\|/g, '\\|');
  };

  const nodes: ConstructorParameters<typeof MarkdownSerializer>[0] = {
    doc: (state, node) => state.renderContent(node),
    paragraph: (state, node, parent, index) => {
      const align = node.attrs.textAlign as string | null | undefined;
      if (align && align !== 'left') lose(losses, 'text alignment');
      d.paragraph!(state, node, parent, index);
    },
    heading: (state, node, parent, index) => {
      const align = node.attrs.textAlign as string | null | undefined;
      if (align && align !== 'left') lose(losses, 'text alignment');
      d.heading!(state, node, parent, index);
    },
    blockquote: d.blockquote!,
    codeBlock: (state, node) => {
      const fence = node.textContent.includes('```') ? '````' : '```';
      state.write(`${fence}${(node.attrs.language as string | null) ?? ''}\n`);
      state.text(node.textContent, false);
      state.ensureNewLine();
      state.write(fence);
      state.closeBlock(node);
    },
    bulletList: (state, node) => state.renderList(node, '  ', () => '- '),
    orderedList: d.ordered_list!,
    listItem: d.list_item!,
    horizontalRule: d.horizontal_rule!,
    hardBreak: d.hard_break!,
    text: d.text!,
    blogImage: (state, node) => {
      const { src, alt, caption, size, align } = node.attrs as Record<string, string>;
      if (node.attrs.scale || (size && size !== 'full') || (align && align !== 'center')) lose(losses, 'image size or alignment');
      lose(losses, 'image dimensions and blur placeholder (re-read when the image is re-inserted)');
      const title = caption ? ` "${caption.replace(/"/g, '\\"')}"` : '';
      state.write(`![${state.esc(alt ?? '')}](${src}${title})`);
      state.closeBlock(node);
    },
    callout: (state, node) => {
      const alert = CALLOUT_TO_ALERT[node.attrs.kind as string] ?? 'NOTE';
      state.wrapBlock('> ', null, node, () => {
        state.write(`[!${alert}]`);
        state.ensureNewLine();
        state.renderContent(node);
      });
    },
    details: (state, node) => {
      state.write('<details>');
      state.ensureNewLine();
      state.renderContent(node);
      state.write('</details>');
      state.closeBlock(node);
    },
    detailsSummary: (state, node) => {
      state.write(`<summary>${escapeHtml(node.textContent)}</summary>`);
      state.closeBlock(node);
    },
    detailsContent: (state, node) => state.renderContent(node),
    table: (state, node) => {
      const rows: PMNode[] = [];
      node.forEach((row) => rows.push(row));
      const first = rows[0];
      if (!first) return state.closeBlock(node);
      const headed = first.firstChild?.type.name === 'tableHeader';
      if (!headed) lose(losses, 'a table with no header row (its first row became the header)');
      rows.forEach((row, index) => {
        const cells: string[] = [];
        row.forEach((cell) => cells.push(cellText(cell)));
        state.write(`| ${cells.join(' | ')} |`);
        state.ensureNewLine();
        if (index === 0) {
          state.write(`|${cells.map(() => ' --- ').join('|')}|`);
          state.ensureNewLine();
        }
      });
      state.closeBlock(node);
    },
    tableRow: () => undefined,
    tableHeader: () => undefined,
    tableCell: () => undefined,
    blockMath: (state, node) => {
      state.write('$$');
      state.ensureNewLine();
      state.text(String(node.attrs.latex ?? ''), false);
      state.ensureNewLine();
      state.write('$$');
      state.closeBlock(node);
    },
    inlineMath: (state, node) => {
      state.write(`$${String(node.attrs.latex ?? '')}$`);
    },
    linkEmbed: (state, node) => {
      state.write(String(node.attrs.url ?? ''));
      state.closeBlock(node);
    },
  };

  /** A mark markdown has no syntax for: its text is kept, the mark is counted. */
  const dropped = (what: string) => ({
    open: () => {
      lose(losses, what);
      return '';
    },
    close: '',
    mixable: true,
  });

  const marks: ConstructorParameters<typeof MarkdownSerializer>[1] = {
    italic: dm.em!,
    bold: dm.strong!,
    code: dm.code!,
    link: dm.link!,
    strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
    underline: dropped('underline'),
    highlight: dropped('highlight'),
    textStyle: {
      open: (_state, mark) => {
        if (mark.attrs.color) lose(losses, 'text colour');
        if (mark.attrs.fontSize) lose(losses, 'text size');
        return '';
      },
      close: '',
      mixable: true,
    },
  };

  return new MarkdownSerializer(nodes, marks);
}

export function toMarkdown(doc: PMNode): Exported {
  const losses: Losses = new Map();
  const markdown = `${serializer(losses).serialize(doc, SERIALIZE_OPTIONS).trimEnd()}\n`;
  const dropped = [...losses].map(([what, count]) => (count === 1 ? what : `${what} (${count})`));
  return { markdown, dropped };
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

export interface Imported {
  html: string;
  /** What was in the file and is not in the post, and why. */
  notes: string[];
}

const escapeAttr = (text: string) => escapeHtml(text).replace(/"/g, '&quot;');

/** `$…$` inline maths. ⚠️ After markdown-it's `escape` rule, so `\$` stays a dollar. */
function inlineMath(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  if (state.src[start] !== '$' || state.src[start + 1] === '$' || state.src[start + 1] === ' ') return false;
  let end = start + 1;
  while (end < state.posMax && (state.src[end] !== '$' || state.src[end - 1] === '\\')) end++;
  if (end >= state.posMax || state.src[end - 1] === ' ' || end === start + 1) return false;
  if (!silent) {
    const token = state.push('math_inline', 'span', 0);
    token.content = state.src.slice(start + 1, end);
  }
  state.pos = end + 1;
  return true;
}

/** `$$` on its own line, the latex, `$$` on its own line. */
function blockMath(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  const lineText = (line: number) => state.src.slice(state.bMarks[line]! + state.tShift[line]!, state.eMarks[line]);
  if (lineText(startLine).trim() !== '$$') return false;
  let line = startLine + 1;
  while (line < endLine && lineText(line).trim() !== '$$') line++;
  if (line >= endLine) return false;
  if (silent) return true;
  const token = state.push('math_block', 'div', 0);
  token.content = Array.from({ length: line - startLine - 1 }, (_, i) => lineText(startLine + 1 + i)).join('\n');
  token.map = [startLine, line + 1];
  state.line = line + 1;
  return true;
}

/**
 * ⭐ A paragraph that is nothing but a url becomes an embed — the inverse of how
 * export writes one. ⚠️ So a bare url alone on a line in any markdown file comes in
 * as a card; that is the rule, and the editor's guide says so. The url is kept
 * exactly as written, so the round trip gives back the same bytes.
 */
function embeds(state: StateCore): void {
  const tokens = state.tokens;
  for (let i = 0; i + 2 < tokens.length; i++) {
    const [open, inline, close] = [tokens[i]!, tokens[i + 1]!, tokens[i + 2]!];
    if (open.type !== 'paragraph_open' || inline.type !== 'inline' || close.type !== 'paragraph_close') continue;
    const text = inline.content.trim();
    if (inline.children?.length !== 1 || inline.children[0]!.type !== 'text' || !embeddableUrl(text)) continue;
    const block = new state.Token('html_block', '', 0);
    block.content = `<figure data-type="linkEmbed" data-url="${escapeAttr(text)}"></figure>\n`;
    tokens.splice(i, 3, block);
  }
}

/** `> [!NOTE]` → a callout, and the marker line removed. */
function alerts(state: StateCore): void {
  const tokens = state.tokens;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i]!.type !== 'blockquote_open') continue;
    const inline = tokens[i + 2];
    if (tokens[i + 1]?.type !== 'paragraph_open' || inline?.type !== 'inline') continue;
    const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/.exec(inline.content);
    if (!match) continue;
    tokens[i]!.attrSet('data-kind', ALERT_TO_CALLOUT[match[1]!]!);
    tokens[i]!.tag = 'aside';
    inline.content = inline.content.slice(match[0].length);
    inline.children = [];
    state.md.inline.parse(inline.content, state.md, state.env, inline.children);
    // the matching close
    let depth = 0;
    for (let j = i + 1; j < tokens.length; j++) {
      if (tokens[j]!.type === 'blockquote_open') depth++;
      if (tokens[j]!.type === 'blockquote_close') {
        if (depth === 0) {
          tokens[j]!.tag = 'aside';
          break;
        }
        depth--;
      }
    }
    // ⚠️ A marker alone on its line leaves an empty first paragraph; drop it.
    if (inline.content.trim() === '') {
      tokens.splice(i + 1, 3);
    }
  }
}

function makeParser(notes: string[]): MarkdownIt {
  // ⚠️ html ON, so `<details>` round-trips. Safe because of where it goes: the
  // editor's schema, which keeps only what it knows — the same as a paste.
  const md = new MarkdownIt({ html: true, linkify: false, breaks: false });
  md.inline.ruler.after('escape', 'math_inline', inlineMath);
  md.block.ruler.before('fence', 'math_block', blockMath, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
  md.core.ruler.after('inline', 'alerts', alerts);
  md.core.ruler.after('alerts', 'embeds', embeds);

  md.renderer.rules.math_inline = (tokens, i) =>
    `<span data-type="inline-math" data-latex="${escapeAttr(tokens[i]!.content)}"></span>`;
  md.renderer.rules.math_block = (tokens, i) =>
    `<div data-type="block-math" data-latex="${escapeAttr(tokens[i]!.content)}"></div>\n`;

  /**
   * ⭐ An image becomes this editor's image — on the media host only. One from
   * anywhere else would put a third-party request in a reader's browser, so it is
   * left out and named, to be uploaded instead.
   */
  md.renderer.rules.image = (tokens, i) => {
    const token = tokens[i]!;
    const src = token.attrGet('src') ?? '';
    const alt = token.content;
    if (!isMediaUrl(src)) {
      notes.push(`the image ${src} is not on the media host, so it was left out — upload it instead`);
      return '';
    }
    const caption = token.attrGet('title') ?? '';
    return (
      `<figure data-type="blogImage"><img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}">` +
      (caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : '') +
      `</figure>`
    );
  };

  return md;
}

export function fromMarkdown(markdown: string): Imported {
  const notes: string[] = [];
  const html = makeParser(notes).render(markdown);
  return { html, notes };
}

/**
 * ⭐ The first `# heading`, as the post's title — a markdown file's title is its first
 * line, and leaving it in the body would print it twice.
 */
export function splitTitle(markdown: string): { title: string | null; body: string } {
  const match = /^\s*#[ \t]+(.+?)[ \t]*#*[ \t]*(?:\r?\n|$)/.exec(markdown);
  if (!match) return { title: null, body: markdown };
  return { title: match[1]!.trim(), body: markdown.slice(match[0].length).replace(/^\s*\n/, '') };
}
