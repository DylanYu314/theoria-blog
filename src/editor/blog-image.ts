import { Node, mergeAttributes } from '@tiptap/core';
// ⛔ From image-widths, NEVER from variants: that module imports sharp, and
// this file is reached from the client editor. See image-widths.ts.
import { VARIANT_WIDTHS } from '@/media/image-widths';
import { clampScale, COLUMN_REM, imageClasses, parseScale } from './image-width';

/**
 * The `blogImage` node §2.4 names (#112).
 *
 * ⛔ THE `src` IS CONSTRAINED TO THE MEDIA HOST, and that is a privacy decision
 * before it is a security one. An image node whose src can be any URL puts a
 * third-party request in a reader's browser — which is exactly what the privacy
 * policy will claim does not happen and what guard 3 will check in Phase 3.
 *
 * ⚠️ Rejection, not filtering. A foreign src makes publish THROW rather than get
 * quietly rewritten, because a silently altered image is a post that says
 * something I did not write.
 */

/** ⭐ The widths a reader can be served. The same list #111 produces. */
export const IMAGE_WIDTHS = VARIANT_WIDTHS;

/**
 * ⚠️ How wide the image sits in the column, NOT a pixel size. Pixel widths were
 * the reason `resizable: false` is set on tables — a layout number in an
 * attribute is a layout number the stylesheet cannot own.
 */
export const IMAGE_SIZES = ['full', 'wide', 'inline'] as const;
export type ImageSize = (typeof IMAGE_SIZES)[number];

export const DEFAULT_IMAGE_SIZE: ImageSize = 'full';

/**
 * ⭐ #214. Where the figure sits in the column.
 *
 * ⛔ ONLY OBSERVABLE AT `inline` SIZE, and that is the fixture warning as much as
 * the documentation. `full` and `wide` images fill the column - `full` is width:100%
 * of it and `wide` breaks out of it with negative margins - so there is no spare
 * room for a margin to push them into. A test that aligns a `full` image passes with
 * alignment doing nothing at all.
 *
 * ⚠️ `center` is the default BECAUSE it is what the blog already renders: an auto
 * margin on both sides is a no-op for a figure that fills its box, so existing posts
 * are unchanged.
 */
export const IMAGE_ALIGNMENTS = ['left', 'center', 'right'] as const;
export type ImageAlign = (typeof IMAGE_ALIGNMENTS)[number];

export const DEFAULT_IMAGE_ALIGN: ImageAlign = 'center';

export interface BlogImageAttrs {
  src: string;
  alt: string;
  caption: string;
  width: number;
  height: number;
  blurhash: string;
  size: ImageSize;
  align: ImageAlign;
  /** ⭐ #354. A whole percent of the column, or null: `size` decides. */
  scale: number | null;
}

export const BlogImage = Node.create({
  name: 'blogImage',
  group: 'block',
  /**
   * ⛔ An atom with no editable content. The caption is an ATTRIBUTE, not child
   * nodes — otherwise it would accept every mark and node in the schema, and a
   * caption containing a table is not a caption.
   */
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src: { default: '' },
      alt: { default: '' },
      caption: { default: '' },
      /** ⚠️ Intrinsic pixel dimensions, so the browser can reserve the box. */
      width: { default: 0 },
      height: { default: 0 },
      blurhash: { default: '' },
      size: { default: DEFAULT_IMAGE_SIZE },
      align: { default: DEFAULT_IMAGE_ALIGN },
      scale: { default: null },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'figure[data-type="blogImage"]',
        getAttrs: (element) => {
          const img = (element as HTMLElement).querySelector('img');
          const figcaption = (element as HTMLElement).querySelector('figcaption');
          return {
            src: img?.getAttribute('src') ?? '',
            alt: img?.getAttribute('alt') ?? '',
            caption: figcaption?.textContent ?? '',
            width: Number(img?.getAttribute('width') ?? 0),
            height: Number(img?.getAttribute('height') ?? 0),
            blurhash: (element as HTMLElement).getAttribute('data-blurhash') ?? '',
            size: (element as HTMLElement).getAttribute('data-size') ?? DEFAULT_IMAGE_SIZE,
            align: (element as HTMLElement).getAttribute('data-align') ?? DEFAULT_IMAGE_ALIGN,
            scale: parseScale((element as HTMLElement).getAttribute('data-scale')),
          };
        },
      },
    ];
  },

  /**
   * ⚠️ This is the EDITOR's rendering. The published page is built by
   * publish.ts's nodeMapping, which adds the srcset and the placeholder — a
   * reader's markup is not this markup, deliberately, and the round-trip test is
   * what keeps the two agreeing about the attributes.
   */
  /**
   * ⛔ A PLAIN-DOM node view, never a React one. This module is imported by the
   * server renderer, and pulling React in here is the same class of mistake as
   * the sharp import that reached the browser bundle.
   *
   * ⚠️ It only ever runs in a browser — the server never calls addNodeView —
   * which is why touching `document` inside it is safe.
   */
  addNodeView() {
    return ({ node, getPos, view }) => {
      /**
       * ⛔ #204. `current`, not a const captured once. Without the `update` below
       * ProseMirror DESTROYS this view and builds a new one every time any
       * attribute changes — so typing an eleven-character caption made eleven new
       * <figure> elements and eleven new <img> elements, each one a fresh element
       * that has loaded nothing yet. Measured, not reasoned: the figure and the img
       * both came back as different objects after three attribute writes.
       *
       * ⚠️ Keeping the view alive is what makes a stale closure possible. The click
       * handler used to be correct only BECAUSE the view was thrown away — it read
       * the attrs it was built with, and those could never be out of date. Now they
       * can, so it reads `current`.
       */
      let current = node.attrs as unknown as BlogImageAttrs;

      const figure = document.createElement('figure');
      figure.dataset.type = 'blogImage';

      const img = document.createElement('img');
      figure.appendChild(img);

      /**
       * ⚠️ The caption is shown even when empty, as a placeholder. An image with
       * no visible caption slot looks like an image that cannot have one.
       */
      const figcaption = document.createElement('figcaption');
      figure.appendChild(figcaption);

      /**
       * ⭐ #354. Drag it to set the width. The slider in the panel is the same thing for
       * a keyboard, so this is hidden from a screen reader.
       */
      const handle = document.createElement('span');
      handle.className = 'blogimage-handle';
      handle.title = 'Drag to resize';
      handle.setAttribute('aria-hidden', 'true');
      figure.appendChild(handle);

      function draw(attrs: BlogImageAttrs): void {
        // ⚠️ ProseMirror's own class says it is selected, and lives on the same element.
        const chosen = figure.classList.contains('ProseMirror-selectednode');
        figure.className = imageClasses(attrs) + (chosen ? ' ProseMirror-selectednode' : '');
        if (attrs.scale === null) delete figure.dataset.scale;
        else figure.dataset.scale = String(attrs.scale);
        figure.dataset.size = attrs.size;
        figure.dataset.align = attrs.align;

        /**
         * ⛔ GUARDED, and this is the whole point of the issue. Assigning `src`
         * the value it already holds is the one line that could put the reload
         * back — the element would survive and fetch anyway, which looks identical
         * to the bug being fixed.
         */
        if (img.getAttribute('src') !== attrs.src) img.src = attrs.src;
        img.alt = attrs.alt;
        // ⚠️ Removed rather than left behind when a dimension goes away, or the
        // browser keeps reserving a box for a shape the image no longer has.
        if (attrs.width) img.width = attrs.width;
        else img.removeAttribute('width');
        if (attrs.height) img.height = attrs.height;
        else img.removeAttribute('height');

        figcaption.textContent = attrs.caption || 'Add a caption…';
        if (attrs.caption) delete figcaption.dataset.empty;
        else figcaption.dataset.empty = 'true';
      }

      draw(current);

      const onClick = (event: Event) => {
        event.preventDefault();
        const pos = getPos();
        if (pos == null) return;
        dispatchImageClick({ pos, attrs: current });
      };
      figure.addEventListener('click', onClick);

      /**
       * ⛔ While dragging, only the class changes. The document is written ONCE, on
       * release, so one drag is one undo.
       */
      const onDrag = (down: PointerEvent) => {
        if (down.button !== 0) return;
        const startWidth = figure.getBoundingClientRect().width;
        const column = COLUMN_REM * parseFloat(getComputedStyle(document.documentElement).fontSize || '16');
        // A centred picture grows on both sides, so its edge moves half as far as its
        // width. A right-aligned one has its handle on the left.
        const direction = current.align === 'center' ? 2 : current.align === 'right' ? -1 : 1;
        let scale = current.scale;

        const move = (event: PointerEvent) => {
          const width = startWidth + (event.clientX - down.clientX) * direction;
          scale = clampScale((width / column) * 100);
          draw({ ...current, scale });
        };
        const stop = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          window.removeEventListener('pointercancel', cancel);
        };
        const cancel = () => {
          stop();
          draw(current);
        };
        const up = () => {
          stop();
          const pos = getPos();
          if (pos == null || scale === current.scale) return;
          view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...current, scale }));
          // ⛔ The panel holds a COPY of the attributes and writes all of them on every
          // change. Without this, the next letter of a caption would undo the drag.
          dispatchImageClick({ pos, attrs: current });
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', cancel);
      };
      handle.addEventListener('pointerdown', onDrag);
      // The figure is draggable, and a browser starts moving it on mousedown.
      handle.addEventListener('mousedown', (event) => event.preventDefault());
      handle.addEventListener('click', (event) => event.stopPropagation());

      return {
        dom: figure,
        /**
         * ⚠️ NO node-type guard here, and that is deliberate. I wrote one, then
         * checked: prosemirror-view calls this as
         * `if (this.spec.update && (this.node.type == node.type || this.spec.multiType))`
         * (dist/index.js, the CustomNodeViewDesc update). `multiType` is not set, so
         * a node of another type never reaches this function and my guard was
         * unreachable. Two rules where either can be deleted with nothing going red
         * means neither is tested.
         */
        update(updated) {
          current = updated.attrs as unknown as BlogImageAttrs;
          draw(current);
          return true;
        },
        /** ProseMirror must not read a drag on the handle as a click or a move. */
        stopEvent: (event) => event.target === handle,
        destroy() {
          figure.removeEventListener('click', onClick);
        },
      };
    };
  },

  renderHTML({ HTMLAttributes, node }) {
    const attrs = node.attrs as unknown as BlogImageAttrs;
    return [
      'figure',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'blogImage',
        'data-size': attrs.size,
        'data-align': attrs.align,
        'data-blurhash': attrs.blurhash,
        ...(attrs.scale === null ? {} : { 'data-scale': String(attrs.scale) }),
        class: imageClasses(attrs),
      }),
      [
        'img',
        {
          src: attrs.src,
          alt: attrs.alt,
          width: String(attrs.width || ''),
          height: String(attrs.height || ''),
        },
      ],
      ['figcaption', {}, attrs.caption],
    ];
  },
});

/**
 * ⭐ #112. Clicking an image opens its panel, the same bridge the maths nodes
 * use (see math-events.ts).
 *
 * ⛔ A DOM EVENT, not a React node view. This module is imported by the SERVER
 * renderer, and a React node view would put React in the shared schema — which
 * is the boundary that already broke once when sharp reached the browser.
 */
export const IMAGE_CLICK_EVENT = 'theoria:image-click';

export interface ImageClickDetail {
  pos: number;
  attrs: BlogImageAttrs;
}

export function dispatchImageClick(detail: ImageClickDetail): void {
  if (typeof document === 'undefined') return;
  document.dispatchEvent(new CustomEvent<ImageClickDetail>(IMAGE_CLICK_EVENT, { detail }));
}
