import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

/**
 * ⭐ #347. Classes on whole blocks, for the review page: this one changed, that one lost
 * its link, this is where I am.
 *
 * ⛔ Decorations, never attributes: they are drawn over the document and are not in it, so
 * none of this can be saved or published.
 *
 * ⛔ What is kept is a PLACE in the text, and the block around it is found again each time.
 * I first kept the decorations and let the editor move them, and it throws one away as soon
 * as it no longer covers exactly one block: pressing Enter in a paragraph, or making it a
 * heading, lost the mark for good.
 *
 * Not in extensions.ts, for the reason ImageDrop is not: the server has no use for it.
 */
interface Mark {
  item: number;
  pos: number;
}
type Groups = Record<string, Mark[]>;
const key = new PluginKey<Groups>('blockMarks');

/** The top-level block at a place: its index, node and start. */
function blockAt(doc: Node, pos: number) {
  const index = doc.resolve(Math.min(pos, doc.content.size)).index(0);
  if (index >= doc.childCount) return null;
  let start = 0;
  for (let i = 0; i < index; i++) start += doc.child(i).nodeSize;
  return { index, start, node: doc.child(index) };
}

export const BlockMarks = Extension.create({
  name: 'blockMarks',
  addProseMirrorPlugins() {
    return [
      new Plugin<Groups>({
        key,
        state: {
          init: () => ({}),
          apply(tr, groups, before) {
            const next: Groups = {};
            for (const [name, marks] of Object.entries(groups)) {
              next[name] = !tr.docChanged
                ? marks
                : marks.flatMap(({ item, pos }) => {
                    const was = before.doc.nodeAt(pos);
                    const to = tr.mapping.mapResult(pos, 1);
                    // A picture is one unit with no inside, so changing its caption looks
                    // like deleting it; it is still there if its kind is.
                    const gone = was?.isBlock && was.isAtom ? tr.doc.nodeAt(to.pos)?.type !== was.type : to.deletedAcross;
                    return gone ? [] : [{ item, pos: to.pos }];
                  });
            }
            const set = tr.getMeta(key) as { name: string; blocks: number[] } | undefined;
            if (set) {
              const starts: number[] = [];
              tr.doc.forEach((node, offset) => starts.push(node.isAtom ? offset : offset + 1));
              next[set.name] = set.blocks.flatMap((block, item) => (starts[block] === undefined ? [] : [{ item, pos: starts[block] }]));
            }
            return next;
          },
        },
        props: {
          decorations(state) {
            const drawn: Decoration[] = [];
            for (const [name, marks] of Object.entries(key.getState(state) ?? {})) {
              for (const index of new Set(marks.map((mark) => mark.pos))) {
                const block = blockAt(state.doc, index);
                if (block) drawn.push(Decoration.node(block.start, block.start + block.node.nodeSize, { class: name }));
              }
            }
            return DecorationSet.create(state.doc, drawn);
          },
        },
      }),
    ];
  },
});

/** Puts the class on these blocks and takes it off every other. */
export function markBlocks(editor: Editor, name: string, blocks: number[]): void {
  editor.view.dispatch(editor.state.tr.setMeta(key, { name, blocks }).setMeta('addToHistory', false));
}

/** Where each marked block is NOW, in the order they were given; -1 for one that is gone. */
export function markedBlocks(editor: Editor, name: string, count: number): number[] {
  const out = new Array<number>(count).fill(-1);
  for (const { item, pos } of key.getState(editor.state)?.[name] ?? []) out[item] = blockAt(editor.state.doc, pos)?.index ?? -1;
  return out;
}
