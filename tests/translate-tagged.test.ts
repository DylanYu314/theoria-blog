import { describe, expect, it } from 'vitest';
import { nodeNames } from '../src/editor/extensions';
import { renderPost } from '../src/render/publish';
import { applyReplies, escapeXml, readReply, unitsOf, type JsonNode, type Unit } from '../src/translate/tagged';

/** ⛔ #345. What goes to a translator, and what is believed when it comes back. */

const t = (text: string, ...marks: NonNullable<JsonNode['marks']>): JsonNode => (marks.length ? { type: 'text', text, marks } : { type: 'text', text });
const p = (...content: JsonNode[]): JsonNode => ({ type: 'paragraph', content });
const doc = (...content: JsonNode[]): JsonNode => ({ type: 'doc', content });
const bold = { type: 'bold' };
const italic = { type: 'italic' };
const link = { type: 'link', attrs: { href: 'https://example.com/secret-path' } };
const code = { type: 'code' };
const math = (latex: string): JsonNode => ({ type: 'inlineMath', attrs: { latex } });

const EVERYTHING = doc(
  { type: 'heading', attrs: { level: 2 }, content: [t('A heading & <more>')] },
  p(t('Read '), t('my notes', link), t(' or run '), t('npm test', code), t(', where '), math('x^2 < y'), t(' holds.'), { type: 'hardBreak' }, t('Bold', bold), t(' and "both"', bold, italic)),
  p(t('Colour', { type: 'textStyle', attrs: { color: '#b91c1c', fontSize: '1.25rem' } }), t(' under', { type: 'underline' }), t(' gone', { type: 'strike' }), t(' lit', { type: 'highlight', attrs: { color: '#fef08a' } })),
  p(t('https://example.com/bare', link)),
  p(),
  { type: 'blockquote', content: [p(t('Quoted'))] },
  { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('Bullet'))] }] },
  { type: 'orderedList', content: [{ type: 'listItem', content: [p(t('Ordered'))] }] },
  { type: 'codeBlock', attrs: { language: 'js' }, content: [t('const secretCode = 1 < 2;')] },
  { type: 'blockMath', attrs: { latex: '\\int secretMath' } },
  { type: 'horizontalRule' },
  { type: 'linkEmbed', attrs: { url: 'https://example.org/secret-embed' } },
  { type: 'blogImage', attrs: { src: 'https://img.yoursite.example/posts/2026/09/01A.png', alt: 'What it shows', caption: 'Its caption', width: 800, height: 600, blurhash: 'L3Eye}y:', size: 'inline', align: 'right', scale: 37 } },
  { type: 'callout', attrs: { kind: 'warning' }, content: [p(t('Careful'))] },
  { type: 'details', content: [{ type: 'detailsSummary', content: [t('Summary')] }, { type: 'detailsContent', content: [p(t('Inside'))] }] },
  { type: 'table', content: [
    { type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 1, rowspan: 1 }, content: [p(t('Header'))] }] },
    { type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1 }, content: [p(t('Cell'))] }] },
  ] },
);
const echo = (d: JsonNode) => { const units = unitsOf(d); return applyReplies(d, units, units.map((u) => u.xml)); };

describe('the round trip', () => {
  it('⛔ the fixture has every node the schema has - the control', () => {
    const found = new Set<string>();
    const walk = (n: JsonNode) => { found.add(n.type); n.content?.forEach(walk); };
    walk(EVERYTHING);
    expect([...found].sort()).toEqual(nodeNames());
  });

  it('⛔ a translator that changes nothing gives back the same document', () => {
    const before = structuredClone(EVERYTHING);
    const { doc: after, problems } = echo(EVERYTHING);
    expect(problems).toEqual([]);
    expect(after).toEqual(before);
    expect(EVERYTHING, 'the English was modified').toEqual(before);
  });

  it('⛔ and one that shouts reaches the reader with everything but the words unchanged', async () => {
    const units = unitsOf(EVERYTHING);
    // Upper-cases words only: never a tag, an entity, or what is inside <k>.
    const shout = (xml: string) => xml.replace(/(<k[^>]*>[^<]*<\/k>|<[^>]*>|&\w+;)|([^<&]+)/g, (_, keep, words) => keep ?? words.toUpperCase());
    const { doc: after, problems } = applyReplies(EVERYTHING, units, units.map((u) => shout(u.xml)));
    expect(problems).toEqual([]);
    const { html } = await renderPost(after);
    for (const words of ['A HEADING &amp; &lt;MORE&gt;', 'MY NOTES', 'QUOTED', 'BULLET', 'ORDERED', 'CAREFUL', 'SUMMARY', 'INSIDE', 'HEADER', 'CELL', 'alt="WHAT IT SHOWS"', '<figcaption>ITS CAPTION</figcaption>']) expect(html).toContain(words);
    for (const kept of ['href="https://example.com/secret-path"', '<code>npm test</code>', 'https://example.com/bare', 'https://example.org/secret-embed', 'secretCode', 'blogimage-w37', '<br']) expect(html).toContain(kept);
    // Nothing but words changed: folded to one case, the two pages are the same page.
    expect(html.toLowerCase()).toBe((await renderPost(EVERYTHING)).html.toLowerCase());
  });
});

describe('what is sent', () => {
  it('⛔ no code block, block maths, embed, or url', () => {
    const sent = unitsOf(EVERYTHING).map((u) => u.xml).join('\n');
    expect(sent).not.toMatch(/secret|https?:|img\.yoursite/);
    expect(sent).toContain('my notes'); // the control: it is not simply empty
  });

  it('formatting is numbered, prose is escaped, code is marked as kept', () => {
    expect(unitsOf(EVERYTHING)[1]!.xml).toBe(
      'Read <m i="1">my notes</m> or run <k i="2">npm test</k>, where <k i="3"/> holds.<k i="4"/><m i="5">Bold</m><m i="6"> and &quot;both&quot;</m>',
    );
    expect(unitsOf(EVERYTHING)[0]!.xml).toBe('A heading &amp; &lt;more&gt;');
  });

  it.each([['a formula', p(math('x'))], ['a number', p(t('3.14 — 42'))], ['only code', p(t('ls', code))], ['nothing', p()]])('%s alone is not worth sending', (_, block) => {
    expect(unitsOf(doc(block))).toEqual([]);
  });

  it('drops the characters XML cannot carry, which a strict parser refuses', () => {
    expect(escapeXml('a\u0000b\u000Bc\td')).toBe('abc\td');
  });
});

describe('⛔ what is believed', () => {
  const unit = unitsOf(doc(p(t('See '), t('this', bold), t(' then '), t('that', link), t(' and '), t('ls', code))))[0]!;
  const good = '见<m i="1">这个</m>，再看<m i="2">那个</m>和<k i="3">ls</k>';
  const read = (reply: string, u: Unit = unit) => readReply(u, reply);

  it('the control: a good reply is accepted, each mark on its own words', () => {
    expect(read(good)).toEqual({ ok: true, content: [t('见'), t('这个', bold), t('，再看'), t('那个', link), t('和'), t('ls', code)] });
  });

  it('⭐ a reordered one is good: Chinese may put the second phrase first', () => {
    const r = read('<m i="2">那个</m>在<m i="1">这个</m>之后<k i="3">ls</k>');
    expect(r.ok).toBe(true);
    expect(r.content[0]).toEqual(t('那个', link));
  });

  it.each([
    ['dropped', '见这个，再看<m i="2">那个</m>和<k i="3">ls</k>', 'tag 1 did not come back'],
    ['duplicated', good + '<m i="1">这个</m>', 'tag 1 came back twice'],
    ['renumbered', good.replace('i="1"', 'i="9"'), 'tag 9 was never sent'],
    ['renamed', good.replace('<m i="1">这个</m>', '<b i="1">这个</b>'), 'not the XML'],
    ['changed in kind', good.replace('<m i="1">这个</m>', '<k i="1">这个</k>'), 'another kind'],
    ['nested', '<m i="1">这<m i="2">那</m></m><k i="3">ls</k>', 'not the XML'],
    ['left open', good.replace('</m>，', '，'), 'not the XML'],
    ['emptied', good.replace('这个', ''), 'tag 1 came back empty'],
    ['a bare ampersand', good + ' & ', 'not the XML'],
  ])('a tag %s is refused, and the words survive without marks', (_, reply, reason) => {
    const r = read(reply);
    expect(r.ok).toBe(false);
    expect(r).toHaveProperty('reason', expect.stringContaining(reason));
    // ⛔ No mark at all: a link on the wrong words is worse than none.
    expect(r.content.filter((n) => n.marks?.some((m) => m.type !== 'code'))).toEqual([]);
    expect(r.content.map((n) => n.text).join('')).toContain('那');
    expect(r.content.map((n) => n.text).join('')).not.toMatch(/<|i="/);
  });

  it('⛔ kept code comes back as the original, whatever was done to it', () => {
    expect(read(good.replace('>ls<', '>列表<')).content.at(-1)).toEqual(t('ls', code));
  });

  it('⛔ a refused reply still has its code, in place and once', () => {
    // The bold tag is gone; the code came back, twice.
    expect(read('这个<k i="3">ls</k>那个<k i="3">ls</k>').content).toEqual([t('这个'), t('ls', code), t('那个')]);
  });

  it('⛔ a formula that vanished is named', () => {
    const u = unitsOf(doc(p(t('Where '), math('E=mc^2'), t(' holds'))))[0]!;
    expect(read('在哪里成立', u)).toMatchObject({ ok: false, lost: ['E=mc^2'], content: [t('在哪里成立')] });
  });

  it.each(['', '  ', '<k i="3"/>'])('nothing usable (%j) leaves the original', (reply) => {
    expect(read(reply)).toMatchObject({ ok: false, content: unit.source });
  });

  it('entities come back as characters, numbered ones too', () => {
    const u = unitsOf(doc(p(t('if a < b & c'))))[0]!;
    expect(read('若 a &lt; b &amp; &#99;&#x21;', u)).toEqual({ ok: true, content: [t('若 a < b & c!')] });
    // ⛔ Once, not twice: `&amp;lt;` is the text "&lt;".
    expect(read('&amp;lt;b', u).content).toEqual([t('&lt;b')]);
  });

  it('two runs that end up side by side with the same marks are one', () => {
    const u = unitsOf(doc(p(t('one', bold), t(' or '), t('two', bold))))[0]!;
    expect(read('或<m i="1">一</m><m i="2">二</m>', u).content).toEqual([t('或'), t('一二', bold)]);
  });
});

describe('a document with one bad reply', () => {
  it('⛔ only that block loses its marks, and it is named', () => {
    const d = doc(p(t('Good '), t('bold', bold)), p(t('Bad '), t('link', link)));
    const { doc: out, problems } = applyReplies(d, unitsOf(d), ['好<m i="1">粗</m>', '坏链接']);
    expect(out).toEqual(doc(p(t('好'), t('粗', bold)), p(t('坏链接'))));
    expect(problems).toEqual([{ path: [1], attribute: null, source: 'Bad link', reason: 'tag 1 did not come back', lost: [] }]);
  });

  it('⛔ the wrong number of replies is an error, never a shift by one', () => {
    const d = doc(p(t('a')), p(t('b')));
    expect(() => applyReplies(d, unitsOf(d), ['x'])).toThrow('sent 2 pieces and got 1 back');
  });
});
