import { editorSchema } from '@/editor/extensions';

/**
 * ⭐ #345, §2.9. A post's text to tagged XML and back. Pure: no network, no key, no database.
 *
 * A translator is given sentences, never the document. Each block's text goes out with
 * its formatting as numbered tags, and what each number MEANS stays here:
 *
 *     Read <m i="1">my notes</m> and run <k i="2">npm test</k>.
 *
 *     m  marked text (bold, a link, a colour): translate the words, keep the tag
 *     k  kept: code, maths, a line break, a url. ⛔ What comes back is the ORIGINAL node,
 *        whatever the translator did to the inside of it
 *
 * ⛔ A reply is accepted only if every tag that went out came back exactly once. Engines do
 * drop tags, and believing otherwise is how a paragraph quietly loses every link. A
 * refused reply still gives its words, without the marks, and says so.
 */

export interface JsonNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: JsonNode[];
}

/** The tag DeepL is told to leave alone: its `ignore_tags`. */
export const KEPT_TAG = 'k';
const MARKED_TAG = 'm';

/** An image's own words. ⚠️ Listed, because nothing in the schema says which attribute is prose. */
const TEXT_ATTRIBUTES: Record<string, string[]> = { blogImage: ['alt', 'caption'] };

/** One thing to translate: a block's inline content, or one attribute of a node. */
export interface Unit {
  /** The indexes to the node from the document's root. */
  path: number[];
  /** Which attribute, or null for the node's own text. */
  attribute: string | null;
  /** What to send. */
  xml: string;
  /** What each number stands for. ⛔ Never sent: links and colours live here. */
  tags: Map<number, JsonNode>;
  source: JsonNode[];
}

export interface Problem {
  path: number[];
  attribute: string | null;
  /** The original words, so the review page can show what this was. */
  source: string;
  reason: string;
  /** Kept pieces the reply left out altogether, as text. */
  lost: string[];
}

// ---------------------------------------------------------------------------
// Out
// ---------------------------------------------------------------------------

// XML 1.0 has no way at all to write these, and a strict parser refuses the request.
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export function escapeXml(text: string): string {
  return text.replace(NOT_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const isUrl = (text: string) => /^(?:https?:\/\/|www\.)\S+$/i.test(text.trim());
const isCode = (node: JsonNode) => node.marks?.some((mark) => mark.type === 'code') ?? false;
const isKept = (node: JsonNode) => node.type !== 'text' || isCode(node) || isUrl(node.text ?? '');
const textOf = (nodes: JsonNode[]) => nodes.map((node) => node.text ?? String(node.attrs?.latex ?? '')).join('');

function toUnit(path: number[], attribute: string | null, source: JsonNode[]): Unit | null {
  // Nothing in it is a word: a formula alone, "3.14", "—".
  if (!source.some((node) => !isKept(node) && /\p{L}/u.test(node.text ?? ''))) return null;

  const tags = new Map<number, JsonNode>();
  let xml = '';
  for (const node of source) {
    if (node.type === 'text' && !node.marks?.length && !isKept(node)) {
      xml += escapeXml(node.text ?? '');
      continue;
    }
    const id = tags.size + 1;
    tags.set(id, node);
    if (!isKept(node)) xml += `<${MARKED_TAG} i="${id}">${escapeXml(node.text ?? '')}</${MARKED_TAG}>`;
    // Code is sent for the grammar around it: "run X to install" reads differently
    // without its X. A url or a formula would only spend characters.
    else if (isCode(node)) xml += `<${KEPT_TAG} i="${id}">${escapeXml(node.text ?? '')}</${KEPT_TAG}>`;
    else xml += `<${KEPT_TAG} i="${id}"/>`;
  }
  return { path, attribute, xml, tags, source };
}

/** One line that is not in the document: the title, the summary. Null when it has no words. */
export function plainUnit(text: string): Unit | null {
  return toUnit([], null, [{ type: 'text', text }]);
}

/**
 * Everything in a document that has words in it, in reading order.
 *
 * ⭐ Which blocks hold prose is asked of the SCHEMA: anything with inline content that is
 * not code. A node added to the editor next year is included without this file knowing.
 */
export function unitsOf(doc: JsonNode): Unit[] {
  const units: Unit[] = [];
  const walk = (node: JsonNode, path: number[]) => {
    const type = editorSchema.nodes[node.type];
    if (!type || type.spec.code) return;
    for (const attribute of TEXT_ATTRIBUTES[node.type] ?? []) {
      const unit = toUnit(path, attribute, [{ type: 'text', text: String(node.attrs?.[attribute] ?? '') }]);
      if (unit) units.push(unit);
    }
    if (type.inlineContent) {
      const unit = toUnit(path, null, node.content ?? []);
      if (unit) units.push(unit);
      return;
    }
    node.content?.forEach((child, i) => walk(child, [...path, i]));
  };
  walk(doc, []);
  return units;
}

// ---------------------------------------------------------------------------
// Back
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Undoes the escaping. Null for a `&` or `<` that is not XML: then nothing in it can be trusted. */
function unescapeXml(text: string): string | null {
  let bad = text.includes('<');
  const out = text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w+));|&/gi, (all, dec?: string, hex?: string, name?: string) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null;
    if (code !== null && code > 0 && code <= 0x10ffff) return String.fromCodePoint(code);
    const known = name ? ENTITIES[name] : undefined;
    if (known === undefined) bad = true;
    return known ?? all;
  });
  return bad ? null : out;
}

const TAG = /<([mk])\s+i\s*=\s*(?:"(\d+)"|'(\d+)')\s*(?:\/>|>([^<]*)<\/\1\s*>)/g;

function withText(node: JsonNode, text: string): JsonNode {
  return { ...node, text };
}

/** Two runs with the same marks side by side are one run, which is how the editor writes them. */
function joined(nodes: JsonNode[]): JsonNode[] {
  const out: JsonNode[] = [];
  for (const node of nodes) {
    const last = out.at(-1);
    if (last?.type === 'text' && node.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(node.marks ?? [])) {
      out[out.length - 1] = withText(last, (last.text ?? '') + (node.text ?? ''));
    } else out.push(node);
  }
  return out;
}

export type Read = { ok: true; content: JsonNode[] } | { ok: false; reason: string; content: JsonNode[]; lost: string[] };

/**
 * One reply, back to nodes.
 *
 * ⭐ Order is free: Chinese may well put the second bold phrase first. Everything else is
 * not: a tag missing, repeated, unknown, renamed, nested or emptied is a refusal.
 */
export function readReply(unit: Unit, reply: string): Read {
  const nodes: JsonNode[] = [];
  const seen = new Set<number>();
  const fail = (reason: string): Read => ({ ok: false, reason, ...plain(unit, reply) });
  const addText = (raw: string): boolean => {
    const text = unescapeXml(raw);
    if (text === null) return false;
    if (text !== '') nodes.push({ type: 'text', text });
    return true;
  };

  let at = 0;
  for (const match of reply.matchAll(TAG)) {
    if (!addText(reply.slice(at, match.index))) return fail('the reply is not the XML it should be');
    at = match.index + match[0].length;

    const id = Number(match[2] ?? match[3]);
    const original = unit.tags.get(id);
    if (!original) return fail(`tag ${id} was never sent`);
    if (seen.has(id)) return fail(`tag ${id} came back twice`);
    seen.add(id);

    if ((match[1] === KEPT_TAG) !== isKept(original)) return fail(`tag ${id} came back as another kind`);
    if (isKept(original)) {
      nodes.push(original);
      continue;
    }
    const text = unescapeXml(match[4] ?? '');
    if (text === null) return fail('the reply is not the XML it should be');
    if (text.trim() === '' && (original.text ?? '').trim() !== '') return fail(`tag ${id} came back empty`);
    if (text !== '') nodes.push(withText(original, text));
  }
  if (!addText(reply.slice(at))) return fail('the reply is not the XML it should be');

  const missing = [...unit.tags.keys()].filter((id) => !seen.has(id));
  if (missing.length > 0) return fail(`tag ${missing.join(', ')} did not come back`);
  if (textOf(nodes).trim() === '') return fail('the reply is empty');
  return { ok: true, content: joined(nodes) };
}

/**
 * ⛔ What a refused reply is still good for: its words, without a single mark. A guess at
 * where a link belongs is worse than no link, because nobody would look.
 *
 * Kept pieces go back where they are recognisable. One the reply left out is returned in
 * `lost`: a missing formula has to be SAID, or the review reads as complete.
 */
function plain(unit: Unit, reply: string): { content: JsonNode[]; lost: string[] } {
  const nodes: JsonNode[] = [];
  const used = new Set<number>();
  const words = (raw: string) => {
    const bare = raw.replace(/<\/?[a-z][^<>]*>/gi, '');
    const text = unescapeXml(bare) ?? bare.replace(/&(lt|gt|amp|quot|apos);/g, (_, name: string) => ENTITIES[name]!);
    if (text !== '') nodes.push({ type: 'text', text });
  };

  let at = 0;
  for (const match of reply.matchAll(TAG)) {
    const id = Number(match[2] ?? match[3]);
    const original = unit.tags.get(id);
    if (match[1] !== KEPT_TAG || !original || !isKept(original)) continue;
    words(reply.slice(at, match.index));
    at = match.index + match[0].length;
    if (!used.has(id)) nodes.push(original);
    used.add(id);
  }
  words(reply.slice(at));

  // Nothing usable came back: the original words, which the review will show as untranslated.
  if (!nodes.some((node) => !isKept(node) && (node.text ?? '').trim() !== '')) return { content: unit.source, lost: [] };
  const lost = [...unit.tags].filter(([id, node]) => isKept(node) && node.type !== 'hardBreak' && !used.has(id)).map(([, node]) => textOf([node]));
  return { content: joined(nodes), lost };
}

/**
 * The document again, with each unit's reply in its place. ⛔ The one passed in is not
 * touched: it is the English.
 */
export function applyReplies(doc: JsonNode, units: Unit[], replies: string[]): { doc: JsonNode; problems: Problem[] } {
  if (replies.length !== units.length) throw new Error(`sent ${units.length} pieces and got ${replies.length} back`);
  const out = structuredClone(doc);
  const problems: Problem[] = [];

  units.forEach((unit, i) => {
    const read = readReply(unit, replies[i]!);
    if (!read.ok) {
      problems.push({ path: unit.path, attribute: unit.attribute, source: textOf(unit.source), reason: read.reason, lost: read.lost });
    }
    const node = unit.path.reduce((at, index) => at.content![index]!, out);
    if (unit.attribute) node.attrs = { ...node.attrs, [unit.attribute]: textOf(read.content) };
    else node.content = read.content;
  });
  return { doc: out, problems };
}
