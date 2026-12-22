import { Node, mergeAttributes } from '@tiptap/core';

/**
 * The `callout` custom node §2.4 names (#122).
 *
 * ⛔ A fixed set of KINDS, not a free class or colour, for the same reason the
 * #121 palettes are finite: the published HTML must carry a class the
 * stylesheet knows, and an arbitrary value would either be unstyled or force an
 * inline style back into the public CSP.
 */
export const CALLOUT_KINDS = ['note', 'warning', 'danger'] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

export const DEFAULT_CALLOUT_KIND: CalloutKind = 'note';

export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  // ⚠️ Block content, so a callout can hold a list or several paragraphs. A
  // callout that only takes inline text is a coloured sentence, not a callout.
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      kind: {
        default: DEFAULT_CALLOUT_KIND,
        parseHTML: (element) => element.getAttribute('data-kind') ?? DEFAULT_CALLOUT_KIND,
        renderHTML: (attributes) => ({ 'data-kind': attributes.kind as string }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'aside[data-kind]' }];
  },

  /**
   * ⭐ <aside>, with the kind as BOTH a data attribute and a class. The class is
   * what the stylesheet uses; the data attribute is what parseHTML reads back,
   * so an edit round-trips. Relying on the class for both would mean parsing a
   * class list, which breaks the moment anything else adds a class.
   */
  renderHTML({ HTMLAttributes, node }) {
    const kind = (node.attrs.kind as string) || DEFAULT_CALLOUT_KIND;
    return [
      'aside',
      mergeAttributes(HTMLAttributes, { class: `callout callout-${kind}` }),
      0,
    ];
  },
});
