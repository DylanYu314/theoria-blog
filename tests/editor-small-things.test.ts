import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countWords, extractPlainText } from '../src/render/text';
import { renderPost, parseDocument } from '../src/render/publish';
import { EMOJI_GROUPS, allEmoji } from '../src/editor/emoji';

/** ⭐ Issue #70 — clear formatting, emoji, and a live count. */

const text = (t: string) => ({ type: 'text', text: t });
const para = (t: string) => ({ type: 'paragraph', content: [text(t)] });

describe('the live count cannot disagree with the published one', () => {
  /**
   * ⭐ The property worth having: being told 500 words while the published post
   * says 480 is the kind of small wrongness that makes a tool untrustworthy.
   *
   * ⚠️ AND WHAT THIS TEST ACTUALLY PROVES. There is ONE implementation -
   * EditorStatus calls the same `countWords(extractPlainText(doc))` that
   * renderPost does, on `editor.state.doc`, which is a PMNode exactly like
   * publish's. They cannot disagree by construction, which is better than a
   * test. What this guards is that coupling: if EditorStatus ever grew its own
   * counter, this is what would notice.
   */
  const documents: [string, unknown][] = [
    ['plain prose', { type: 'doc', content: [para('one two three four five')] }],
    [
      'several blocks',
      {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 2 }, content: [text('A heading here')] },
          para('And a paragraph after it.'),
        ],
      },
    ],
    [
      'CJK, which is counted per character',
      { type: 'doc', content: [para('这是一个测试 and english')] },
    ],
    /**
     * ⚠️ An EMPTY paragraph has no `content` at all. My first attempt used a
     * text node containing '', which ProseMirror rejects outright - "Empty text
     * nodes are not allowed". The fixture was invalid, not the code, and an
     * empty document is exactly the state the editor is in when I open it.
     */
    ['empty', { type: 'doc', content: [{ type: 'paragraph' }] }],
  ];

  for (const [name, json] of documents) {
    it(`⛔ ${name}: the editor path and the publish path agree`, async () => {
      // The editor path: the parsed document, exactly what editor.state.doc is.
      const editorWords = countWords(extractPlainText(parseDocument(json)));
      // The publish path: whatever renderPost stored.
      const published = await renderPost(json);
      expect(editorWords).toBe(published.wordCount);
    });
  }

  it('⛔ THE CONTROL — the counts are not all zero', () => {
    // Two implementations that both return 0 agree perfectly and prove nothing.
    const counted = countWords(extractPlainText(parseDocument(documents[0]![1])));
    expect(counted).toBe(5);
  });

  it('⚠️ EditorStatus imports from the leaf module, not from publish.ts', () => {
    /**
     * ⛔ publish.ts pulls in Shiki, DOMPurify and KaTeX. Importing the word
     * count from there would drag all of it into the browser bundle for the
     * sake of a number in the corner of the editor.
     */
    const source = readFileSync('src/editor/EditorStatus.tsx', 'utf8');
    expect(source).toContain("from '@/render/text'");
    expect(source).not.toContain("from '@/render/publish'");
  });
});

describe('the emoji panel', () => {
  it('⛔ every entry is a single visible emoji, not an empty string', () => {
    const all = allEmoji();
    expect(all.length).toBeGreaterThanOrEqual(30);
    for (const emoji of all) {
      expect(emoji.trim()).not.toBe('');
      // ⚠️ A stray plain letter would mean I pasted something wrong; every
      // entry should be outside the ASCII range.
      expect(emoji.codePointAt(0)!).toBeGreaterThan(0x2000);
    }
  });

  it('⚠️ there are no duplicates across the groups', () => {
    const all = allEmoji();
    expect(new Set(all).size).toBe(all.length);
  });

  it('every group has a label and some emoji', () => {
    expect(EMOJI_GROUPS.length).toBeGreaterThanOrEqual(3);
    for (const group of EMOJI_GROUPS) {
      expect(group.label.length).toBeGreaterThan(2);
      expect(group.emoji.length).toBeGreaterThan(0);
    }
  });

  it('⭐ an emoji survives publish as plain text', async () => {
    // Emoji are TEXT - no node, no mark, nothing for the sanitiser to allow.
    // This is what proves that claim rather than assuming it.
    const rendered = await renderPost({ type: 'doc', content: [para('done ⭐ and ⚠️ too')] });
    expect(rendered.html).toContain('⭐');
    expect(rendered.html).toContain('⚠️');
    expect(rendered.plainText).toContain('⭐');
  });
});

describe('clear formatting', () => {
  it('⛔ the toolbar clears NODES as well as marks', () => {
    /**
     * ⚠️ `unsetAllMarks()` alone leaves the block type - a heading stays a
     * heading, which is not what "clear formatting" means to anyone who clicks
     * it. This asserts the button does both, because the failure is silent:
     * the marks go, the heading stays, and it looks like it half-worked.
     */
    const source = readFileSync('src/editor/Toolbar.tsx', 'utf8');
    expect(source).toMatch(/unsetAllMarks\(\)\s*\.clearNodes\(\)/);
  });
});
