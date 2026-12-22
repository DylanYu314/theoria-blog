import { Node, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

/**
 * ⭐ #245. A link shown as a card, or a YouTube video as a player.
 *
 * ⚠️ The node holds ONLY the url. What it looks like — title, picture — is fetched
 * at publish through the SSRF guard (src/embeds/) and rendered then; the editor
 * shows the url in a box, because fetching from the editor would make my browser
 * contact the site, which is the one thing the published page promises not to do.
 */

export const MAX_EMBED_URL_LENGTH = 2048;

/** http(s), parseable, and nothing else on the line. */
export function embeddableUrl(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === '' || /\s/.test(trimmed) || trimmed.length > MAX_EMBED_URL_LENGTH) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    linkEmbed: {
      insertLinkEmbed: (url: string) => ReturnType;
    };
  }
}

export const LinkEmbed = Node.create({
  name: 'linkEmbed',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      url: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-url') ?? '',
        renderHTML: (attributes) => ({ 'data-url': attributes.url as string }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'figure[data-type="linkEmbed"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return [
      'figure',
      mergeAttributes(HTMLAttributes, { 'data-type': 'linkEmbed', class: 'embed-editor' }),
      ['span', { class: 'embed-editor-label' }, 'Embed'],
      ['span', { class: 'embed-editor-url' }, node.attrs.url as string],
    ];
  },

  addCommands() {
    return {
      insertLinkEmbed:
        (url) =>
        ({ commands }) => {
          const clean = embeddableUrl(url);
          if (!clean) return false;
          return commands.insertContent({ type: this.name, attrs: { url: clean } });
        },
    };
  },

  /**
   * ⭐ The way in: paste a url, alone, into an EMPTY paragraph. Pasted into a
   * sentence it stays an ordinary link — the rule is "on its own line", which is
   * what makes a card the obvious reading of the paste rather than a surprise.
   */
  addProseMirrorPlugins() {
    const type = this.type;
    return [
      new Plugin({
        key: new PluginKey('linkEmbedPaste'),
        props: {
          handlePaste(view, event) {
            const url = embeddableUrl(event.clipboardData?.getData('text/plain') ?? '');
            if (!url) return false;
            const { $from, empty } = view.state.selection;
            const parent = $from.parent;
            if (!empty || parent.type.name !== 'paragraph' || parent.content.size !== 0) return false;
            const node = type.create({ url });
            const from = $from.before();
            view.dispatch(view.state.tr.replaceWith(from, from + parent.nodeSize, node).scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});
