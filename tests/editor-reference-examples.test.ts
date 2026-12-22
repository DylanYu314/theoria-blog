// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { editorExtensions } from '../src/editor/extensions';
import { referenceEntries } from '../src/editor/reference';

/**
 * ⭐ Issue #147. The formatting reference listed keystrokes and showed nothing,
 * so finding the thing I wanted meant trying them one at a time. It now shows
 * the effect.
 *
 * ⛔ An example is a PROMISE ABOUT THE EDITOR: "this is what you get". These
 * tests parse every example through the editor's own schema and assert the node
 * or mark it claims to demonstrate actually comes out. Without that, the panel
 * can quietly start advertising something the editor cannot produce - which is a
 * worse lie than showing nothing, and the exact failure #69 is about.
 */

function parse(html: string): { nodes: string[]; marks: string[] } {
  const element = document.createElement('div');
  document.body.appendChild(element);
  const editor = new Editor({ element, extensions: editorExtensions, content: html });
  const nodes: string[] = [];
  const marks: string[] = [];
  editor.state.doc.descendants((node) => {
    nodes.push(node.type.name);
    for (const mark of node.marks) marks.push(mark.type.name);
    return true;
  });
  editor.destroy();
  return { nodes, marks };
}

const entries = referenceEntries();

describe('every reference entry shows what it promises', () => {
  it('⛔ the control - there are entries, and they all carry an example', () => {
    // Every assertion below is trivially true of an empty list.
    expect(entries.length).toBeGreaterThanOrEqual(15);
    const missing = entries.filter((entry) => !entry.example).map((entry) => entry.name);
    expect(missing, 'entries with no example').toEqual([]);
  });

  /**
   * ⭐ The example must produce the very thing its entry is keyed by. The entry
   * for `blockquote` showing a bulleted list would pass any test that only
   * checked the html was non-empty.
   */
  it.each(entries.map((entry) => ({ name: entry.name, example: entry.example! })))(
    'the $name example really produces a $name',
    ({ name, example }) => {
      const { nodes, marks } = parse(example);
      expect([...nodes, ...marks], `${name}'s example produced ${nodes.join(',')}`).toContain(name);
    },
  );

  /**
   * ⛔ THE CONTROL FOR THAT CONTROL. If the parser silently produced every node
   * name for any input, the assertions above would all pass. A paragraph of
   * plain text must produce a paragraph and nothing more interesting.
   */
  it('and the parser is not simply agreeing with everything', () => {
    const { nodes, marks } = parse('<p>just words</p>');
    expect(nodes).toContain('paragraph');
    expect(nodes).not.toContain('blockquote');
    expect(nodes).not.toContain('table');
    expect(marks).not.toContain('bold');
  });

  /**
   * ⚠️ Nothing in an example may be a node the schema would reject. `fromJSON`
   * throws on an unknown node at publish, so an example built from markup the
   * schema drops would render as a bare paragraph in the panel and teach me
   * something false.
   */
  it('and no example is silently reduced to bare text', () => {
    for (const entry of entries) {
      const { nodes } = parse(entry.example!);
      const interesting = nodes.filter((n) => n !== 'doc' && n !== 'paragraph' && n !== 'text');
      const isMarkOnly = ['bold', 'italic', 'strike', 'underline', 'code', 'link', 'highlight', 'textStyle'];
      if (isMarkOnly.includes(entry.name)) continue;
      expect(interesting, `${entry.name}'s example collapsed to plain text`).not.toEqual([]);
    }
  });
});
