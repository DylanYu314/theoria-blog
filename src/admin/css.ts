/**
 * The admin stylesheet, as a string.
 *
 * ⭐ In its own module so a test can read it. It used to live inline in
 * layout.tsx, where the only way to assert anything about it was a regex over a
 * .tsx file - and #142 was four rules that did not exist, which is exactly the
 * thing a computed-style test catches and a regex does not.
 *
 * ⛔ Still an inline <style> when rendered, not a file. The admin CSP keeps
 * 'unsafe-inline' on purpose, for Tiptap and KaTeX. The PUBLIC side cannot, and
 * that is why public/post.css is a real file - see render/stylesheet.ts.
 *
 * ⚠️ In src/admin/, deliberately NOT under src/app/(admin). Guard 2 requires
 * every module in that tree to call requireAdmin(), and it caught this file the
 * moment I put it there. The right answer was to move the file, not to widen
 * the allowlist - an allowlist entry is permanent, and this is a string of css
 * with no data and no database in it. AdminNav and the row actions already live
 * here for the same reason.
 */
import { imageWidthRules } from '@/editor/image-width';

export const ADMIN_CSS = `
        .admin { max-width: 34rem; margin: 0 auto; padding: 3rem 1.25rem;
          font: 15px/1.6 ui-sans-serif, system-ui, sans-serif; color: #1c1c1c; }
        .admin h1 { font-size: 1.4rem; margin: 0 0 .25rem; }
        .admin p.lede { color: #555; margin: 0 0 2rem; }
        .admin button { font: inherit; padding: .65rem 1.1rem; border-radius: 8px;
          border: 1px solid #1c1c1c; background: #1c1c1c; color: #fff; cursor: pointer; }
        .admin button[disabled] { opacity: .5; cursor: default; }
        /* ⛔ #270. border-box, so width:100% INCLUDES the padding and border. Without
           it every admin text box ran ~24px past the right edge of its column. */
        .admin input, .admin textarea, .admin select { box-sizing: border-box; }
        .admin input { font: inherit; padding: .6rem .7rem; width: 100%;
          border: 1px solid #bbb; border-radius: 8px; margin-bottom: .9rem; }
        .admin .msg { margin-top: 1.25rem; padding: .75rem .9rem; border-radius: 8px; }
        .admin .msg.err { background: #fdeaea; color: #8a1f1f; }
        .admin .msg.ok { background: #e9f6ec; color: #1d6b2f; }
        .admin code { background: #f2f2f2; padding: .1rem .35rem; border-radius: 4px; }
        .admin h2 { font-size: 1.05rem; margin: 2.5rem 0 .75rem; }
        .admin button.danger { background: #fff; color: #8a1f1f; border-color: #d9a5a5; }
        .admin button.linkish { background: none; border: none; padding: 0; color: inherit;
          text-decoration: underline; font: inherit; }
        .admin ul.devices { list-style: none; margin: 0 0 1.25rem; padding: 0; }
        .admin ul.devices li { display: flex; gap: 1rem; align-items: center;
          justify-content: space-between; padding: .8rem 0; border-top: 1px solid #e6e6e6; }
        .admin ul.devices li:last-child { border-bottom: 1px solid #e6e6e6; }
        .admin ul.devices strong { overflow-wrap: anywhere; }
        .admin .meta { color: #777; font-size: .82rem; margin-top: .2rem; }

        /* The editor needs more room than a settings page. */
        .admin:has(main.wide) { max-width: 52rem; }

        /* ⛔ #213. NO overflow:hidden here, and that is the whole reason the toolbar
           can float. overflow:hidden makes an element a scroll container, and a
           position:sticky child sticks inside its nearest scrolling ancestor - so
           the toolbar would stick to THIS box, which never scrolls, and nothing
           would appear to happen. It was here only to clip the rounded corners, so
           the corners are declared on the two children that own them instead. */
        .editor-shell { border: 1px solid #ddd; border-radius: 10px;
          background: #fff; }
        /* ⭐ #201. position:relative HERE is what keeps the pop-out panels on
           screen. They used to be anchored to their own button, and a 22rem box
           anchored at left:0 on a button near the right-hand end of a wrapping
           toolbar starts off the edge of the page - max-width constrains a
           panel's WIDTH, never its POSITION. Anchored to the toolbar instead,
           every panel opens inside the writing column whichever button opened it. */
        /* ⛔ #213. STICKY, and z-index 20 is load-bearing in a way that is easy to
           get wrong. A positioned element with a z-index creates a stacking
           context, so the pop-out panels' own z-index:20 becomes LOCAL to this bar
           - what decides whether a panel paints over the reference strip is no
           longer the panel's number but THIS one. Since #300 the strip is 30,
           above this bar, and drops to 10 only while a panel is open - see .guide.
           The test in editor-guide.test.tsx compares these, not the panel and
           the strip.
           ⚠️ The background must stay opaque or the writing scrolls through it.

           ⚠️ THE PHONE IS NOT VERIFIED. This bar WRAPS, so at narrow widths it is
           two or three rows, and a sticky three-row bar eats a lot of a short
           screen. I have not measured it on a device and I am not inventing a
           breakpoint to guard it.
           ⛔ And the obvious guard is RULED OUT, which is the part worth writing
           down: capping this with max-height plus overflow-y:auto would clip every
           pop-out panel, because #201 made them absolutely positioned CHILDREN of
           this element and an auto-overflow parent clips them. So the fix, if the
           phone needs one, is a media query that stops it sticking - not a scroll
           box. */
        .toolbar { position: sticky; top: 0; z-index: 20;
          border-radius: 10px 10px 0 0;
          display: flex; flex-wrap: wrap; gap: .25rem; align-items: center;
          padding: .5rem; border-bottom: 1px solid #eee; background: #fafafa; }
        .toolbar .sep { width: 1px; height: 1.3rem; background: #ddd; margin: 0 .35rem; }
        /* ⭐ #121 - the swatches and the size select. */
        .toolbar .swatches { display: inline-flex; gap: .15rem; align-items: center; }
        .admin button.sw { width: 1.15rem; height: 1.15rem; padding: 0; border: 1px solid #bbb;
          border-radius: 3px; cursor: pointer; font-size: .7rem; line-height: 1; }
        .admin button.sw.on { outline: 2px solid #111; outline-offset: 1px; }
        .admin button.sw.none { background: #fff; color: #666; }
        /* ⭐ #149 - the colour wheel, sized to match the swatches beside it. The
           native control draws its own swatch, so the label is just the box. */
        /* ⚠️ The size lives on button.sw, and the wheel is a LABEL, so it has to
           repeat it or it collapses to nothing beside the swatches. */
        .toolbar .sw.wheel { display: inline-block; width: 1.15rem; height: 1.15rem;
          padding: 0; overflow: hidden; border: 1px solid #bbb; border-radius: 3px;
          cursor: pointer; vertical-align: middle; }
        .toolbar .sw.wheel input[type="color"] { display: block; width: 100%; height: 100%;
          padding: 0; margin: 0; border: 0; background: none; cursor: pointer; }
        .toolbar .tbsize { display: inline-flex; gap: .2rem; align-items: center; }
        .toolbar .tbsize input.sizerem { font: inherit; font-size: .8rem; width: 4rem;
          padding: .1rem .25rem; border: 1px solid #ccc; border-radius: 4px; }
        .toolbar .tbsize select { font: inherit; font-size: .8rem; padding: .1rem .2rem; }
        /* ⭐ #70 - emoji panel and the live count. */
        /* ⛔ #201. NOT positioned - that is what made the panel resolve against
           this button instead of the toolbar. See .toolbar above. */
        .toolbar .emojipanel { display: inline-block; }
        /* ⭐ #201. Anchored to the TOOLBAR, not to the emoji button, so the panel
           cannot start off the right edge. top:100% is below the whole wrapping
           toolbar rather than 2rem below its first row, which would have
           overlapped the rows beneath it. */
        .toolbar .emojigrid { position: absolute; top: 100%; left: .5rem; z-index: 20;
          width: 17rem; max-width: calc(100% - 1rem);
          background: #fff; border: 1px solid #ccc; border-radius: 4px;
          padding: .5rem; box-shadow: 0 2px 8px rgba(0,0,0,.15); display: block; }
        /* ⭐ #148 - search and skin tones, now that it is the whole set. */
        .toolbar .emojisearch { display: block; margin-bottom: .4rem; }
        .toolbar .emojisearch input { font: inherit; font-size: .85rem; width: 100%;
          padding: .35rem .5rem; border: 1px solid #bbb; border-radius: 6px; margin: 0; }
        /* ⭐ #185 - category tabs, along the top, the way a phone keyboard has
           them. ⚠️ They SCROLL sideways rather than wrapping: ten tabs wrapping
           to a second row would push the grid down by a line the moment the
           dataset arrives, which is the reflow the disabled placeholders exist
           to avoid. */
        .toolbar .emojicats { display: flex; gap: .1rem; margin-bottom: .4rem;
          overflow-x: auto; padding-bottom: .25rem; border-bottom: 1px solid #eee; }
        .admin button.cat { font-size: 1.05rem; line-height: 1; padding: .2rem .3rem;
          border: 1px solid transparent; background: none; cursor: pointer;
          border-radius: 4px; flex: 0 0 auto; }
        .admin button.cat:hover:not(:disabled) { background: #eee; }
        .admin button.cat.on { border-color: #1c1c1c; background: #f0f0f0; }
        .admin button.cat:disabled { opacity: .35; cursor: default; }
        .toolbar .emojitones { display: flex; gap: .15rem; margin-bottom: .45rem; }
        .admin button.tone { font-size: 1rem; line-height: 1; padding: .15rem .25rem;
          border: 1px solid transparent; background: none; cursor: pointer; border-radius: 4px; }
        .admin button.tone.on { border-color: #1c1c1c; background: #f0f0f0; }
        /* ⚠️ 1,914 emoji will not fit in a panel. The grid scrolls; the search
           box and the tones stay put above it. */
        .toolbar .emojigroup { display: block; margin-bottom: .35rem;
          max-height: 14rem; overflow-y: auto; }
        .toolbar .emojilabel { display: block; font-size: .7rem; color: #666;
          text-transform: uppercase; letter-spacing: .04em; margin-bottom: .15rem; }
        .admin button.em { font-size: 1.05rem; line-height: 1; padding: .15rem .25rem;
          border: 0; background: none; cursor: pointer; border-radius: 3px; }
        .admin button.em:hover { background: #eee; }
        .toolbar .emojihint { display: block; font-size: .7rem; color: #666;
          border-top: 1px solid #eee; padding-top: .35rem; margin-top: .25rem; }
        /* ⭐ #112 - images in the canvas, and the panel for editing one. */
        /* ⛔ #201. NOT positioned, for the reason on .toolbar. */
        .toolbar .imagepanel { display: inline-flex; gap: .25rem;
          align-items: center; }
        .admin label.imagepick { display: inline-flex; align-items: center; justify-content: center;
          font: inherit; font-size: .85rem; min-width: 2.1rem; padding: .3rem .5rem;
          border-radius: 6px; border: 1px solid transparent; background: none; color: #333;
          cursor: pointer; margin: 0; }
        .admin label.imagepick:hover { background: #ececec; }
        .admin label.imagepick.on { background: #1c1c1c; color: #fff; }
        /* ⭐ #201. Anchored to the TOOLBAR - this is the panel that was cut in
           half off the right edge. max-width is now relative to the toolbar, so
           it bounds the panel's right edge rather than only its width. */
        .toolbar .imageform { position: absolute; top: 100%; left: .5rem; z-index: 20;
          width: 22rem; max-width: calc(100% - 1rem);
          background: #fff; border: 1px solid #ccc; border-radius: 4px;
          padding: .6rem; box-shadow: 0 2px 8px rgba(0,0,0,.15); display: block; }
        .toolbar .imageform label { font-size: .7rem; text-transform: uppercase;
          letter-spacing: .06em; color: #666; margin: .4rem 0 .2rem; }
        .toolbar .imageform input[type="text"] { font: inherit; font-size: .85rem; width: 100%;
          padding: .35rem .5rem; border: 1px solid #bbb; border-radius: 6px; margin: 0; }
        .toolbar .imageform .row { display: flex; gap: .4rem; margin-top: .5rem; flex-wrap: wrap; }

        /* ⭐ The canvas image. ⚠️ The canvas is NOT the published page - post.css
           styles that one - so these rules exist separately, and the drift test
           for callout colours does not cover them because nothing here is a
           colour the reader also sees. */
        .prose figure.blogimage { margin: 1.5rem 0; cursor: pointer; position: relative; }
        /* ⛔ #354. width, as in post.css. It was max-width, so a small picture sat at its
           own size here and filled the figure on the published page. */
        .prose figure.blogimage img { display: block; width: 100%; height: auto;
          border-radius: 4px; background: #f0f0ef; }
        /* ⛔ #214. The cap moved from the IMG to the FIGURE, to match post.css.
           It was on the img here and on the figure there, which meant an alignment
           margin would have moved the image on the published page and done nothing
           in the canvas - the figure was full width, so there was no spare room for
           a margin to push anything into. Two stylesheets capping different elements
           is the #141/#142 shape: the screen whose job is showing me the published
           page showing me something else. */
        .prose figure.blogimage.blogimage-inline { max-width: 20rem; }
        /* ⭐ #354. Any width: the same rules post.css has, from the same function. */
        ${imageWidthRules('.prose')}
        /* ⚠️ At the BOTTOM of the picture: the open panel covers the top left, which is where
           a right-aligned picture has its handle. */
        /* #347. The review page: the English beside the Chinese, following it. */
        .admin:has(main.review) { max-width: 96rem; }
        .review .notes { margin: .5rem 0 0; padding-left: 1.2rem; font-size: .9rem; }
        .review .notes button.linkish { text-align: left; }
        .review .check { margin: .5rem 0 0; }
        .review .names { margin: .9rem 0; }
        .review .names summary { cursor: pointer; font-size: .9rem; }
        .review .names form { border-left: 3px solid #e2e2e2; padding-left: .9rem; }
        .review .sides { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1.5rem;
          align-items: start; margin-top: 1.25rem; }
        .review .english { position: sticky; top: 0; height: 100vh; overflow-y: auto;
          box-sizing: border-box; border: 1px solid #e2e2e2; border-radius: 10px; background: #fafafa; }
        .review .english > p { margin: 1rem 1.4rem 0; }
        .review .source-title { font-weight: 600; }
        /* The Chinese starts lower, under its fields and toolbar. Room above lets the first blocks line up. */
        .review .english .prose { min-height: 0; padding-top: 18rem; padding-bottom: 60vh; }
        .review .english .blogimage-handle { display: none; }
        /* An outline and no background: a code block is light on dark, and a pale background hid its text. */
        .review .prose > .is-here { outline: 3px solid #b9ceff; outline-offset: .3rem; border-radius: 2px; }
        .review .prose > .was-changed { border-left: 4px solid #c98a00; padding-left: .6rem; }
        .review .prose > .lost-marks { border-left: 4px solid #b3261e; padding-left: .6rem; }
        @media (max-width: 60rem) {
          .review .sides { grid-template-columns: minmax(0, 1fr); }
          .review .english { height: 32vh; z-index: 25; }
          .review .english .prose { padding-top: 1.25rem; }
          /* Not sticky: under the English it would leave three lines to write in. */
          .review .chinese .toolbar { position: relative; }
        }
        .prose .blogimage-handle { position: absolute; bottom: 3rem; right: .5rem; width: 1.5rem;
          height: 3.5rem; border-radius: 6px; background: #1d4ed8; border: 2px solid #fff;
          box-shadow: 0 1px 4px rgba(0,0,0,.4); cursor: ew-resize; opacity: 0; touch-action: none; }
        .prose .blogimage-align-right .blogimage-handle { right: auto; left: .5rem; }
        .prose figure.blogimage:hover .blogimage-handle, .prose .ProseMirror-selectednode .blogimage-handle { opacity: 1; }
        @media (hover: none) { .prose .blogimage-handle { opacity: .8; } }
        .toolbar .imageform .widthrow { display: flex; gap: .5rem; align-items: center; }
        .toolbar .imageform .widthrow input[type="range"] { flex: 1; min-width: 0; }
        .toolbar .imageform .widthrow input[type="number"] { font: inherit; font-size: .85rem; width: 4.5rem;
          padding: .35rem .4rem; border: 1px solid #bbb; border-radius: 6px; margin: 0; }
        /* ⭐ #214. Alignment, and it is ONLY observable at inline size - full and
           wide images fill the column, so an auto margin has nothing to give.
           center is the default and is a no-op for a figure that fills its box,
           which is why existing posts do not move. */
        .prose figure.blogimage-align-center { margin-left: auto; margin-right: auto; }
        .prose figure.blogimage-align-left { margin-left: 0; margin-right: auto; }
        .prose figure.blogimage-align-right { margin-left: auto; margin-right: 0; }
        /* ⭐ #354. The canvas is wider than the published 40rem column, so a full picture
           looked bigger here than it is and the first bit of a drag did nothing. After
           the alignment rules: a full picture has nothing to align. */
        .prose figure.blogimage.blogimage-full { max-width: 40rem; margin-left: auto; margin-right: auto; }
        .prose figure.blogimage figcaption { margin-top: .4rem; font-size: .85rem; color: #666; }
        /* ⚠️ An empty caption still shows its slot, or an image with no visible
           caption looks like an image that cannot have one. */
        .prose figure.blogimage figcaption[data-empty="true"] { color: #aaa; font-style: italic; }
        .prose figure.blogimage.ProseMirror-selectednode img { outline: 2px solid #1d4ed8;
          outline-offset: 2px; }

        /* ⭐ #146 - the maths panel. It replaces a window.prompt, which could
           not show me the formula while I typed it and could not be reopened on
           an existing one. */
        /* ⛔ #201. NOT positioned, for the reason on .toolbar. This panel had the
           same defect as the image one and had simply not bitten yet - it is
           narrower and earlier in the toolbar. */
        .toolbar .mathpanel { display: inline-flex; gap: .25rem; }
        .toolbar .mathform { position: absolute; top: 100%; left: .5rem; z-index: 20;
          width: 20rem; max-width: calc(100% - 1rem);
          background: #fff; border: 1px solid #ccc; border-radius: 4px;
          padding: .6rem; box-shadow: 0 2px 8px rgba(0,0,0,.15); display: block; }
        .toolbar .mathform label { font-size: .7rem; text-transform: uppercase;
          letter-spacing: .06em; color: #666; margin-bottom: .3rem; }
        .toolbar .mathform textarea { font: inherit; font-family: ui-monospace, Menlo, monospace;
          font-size: .85rem; width: 100%; padding: .4rem .5rem; border: 1px solid #bbb;
          border-radius: 6px; resize: vertical; }
        .toolbar .mathform .row { display: flex; gap: .4rem; margin-top: .45rem; }
        .toolbar .mathhint { display: block; font-size: .7rem; color: #666; margin-top: .45rem; }
        /* ⛔ Both maths nodes are atoms. Without a selected state, a selected
           formula looks exactly like an unselected one - so the backspace that
           takes the whole thing arrives with no warning. */
        .prose .ProseMirror-selectednode { outline: 2px solid #1d4ed8; outline-offset: 2px;
          border-radius: 3px; }
        /* The node views draw a wrapper with no styling of its own. */
        .prose .tiptap-mathematics-render--editable { cursor: pointer; }
        .prose [data-type="block-math"] { display: block; text-align: center; margin: 1.25rem 0; }
        .prose [data-type="inline-math"] { display: inline-block; }

        .editorstatus { font-size: .8rem; color: #666; margin: .4rem 0 0;
          text-align: right; }
        /* ⚠️ The editor keeps its INLINE styles - the admin CSP allows them on
           purpose. Only the published page gets classes, which is the whole
           point of §2.4 step 6. */
        .admin button.tb { font: inherit; font-size: .85rem; min-width: 2.1rem;
          padding: .3rem .5rem; border-radius: 6px; border: 1px solid transparent;
          background: none; color: #333; cursor: pointer; }
        .admin button.tb:hover:not([disabled]) { background: #ececec; }
        .admin button.tb.on { background: #1c1c1c; color: #fff; }

        /* ⚠️ #213. The bottom corners live here now that the shell no longer clips. */
        .prose { padding: 1.25rem 1.4rem; min-height: 22rem; outline: none;
          border-radius: 0 0 10px 10px;
          font-size: 1.02rem; line-height: 1.7; }
        .prose:focus { outline: none; }
        .prose > :first-child { margin-top: 0; }
        .prose h2 { font-size: 1.35rem; margin: 1.8rem 0 .5rem; }
        .prose h3 { font-size: 1.15rem; margin: 1.5rem 0 .4rem; }
        .prose h4 { font-size: 1rem; margin: 1.3rem 0 .3rem; }
        .prose blockquote { border-left: 3px solid #ddd; margin: 1.2rem 0;
          padding-left: 1rem; color: #555; }
        .prose pre { background: #1c1c1c; color: #f2f2f2; padding: .9rem 1rem;
          border-radius: 8px; overflow-x: auto; font-size: .88rem; }
        .prose pre code { background: none; padding: 0; color: inherit; }
        .prose code { background: #f2f2f2; padding: .1rem .3rem; border-radius: 4px;
          font-size: .9em; }
        .prose a { color: #1155cc; }
        .prose hr { border: none; border-top: 1px solid #ddd; margin: 1.6rem 0; }
        .prose ul, .prose ol { padding-left: 1.4rem; }

        /* ⭐ #142 - callouts, tables and collapsible sections were being
           inserted correctly and drawing NOTHING. The .prose rules had none for any
           of them, so a callout looked like an ordinary paragraph and a freshly
           inserted 3x3 table looked like three blank lines - which is why I had
           no idea how the table button worked.

           ⚠️ The COLOURS are the ones post.css uses, and a test holds the two
           copies identical. The canvas cannot simply load post.css: that file
           styles bare body, h1 and a, which the admin UI also uses, and Next's
           docs warn global css is not removed when navigating between routes.
           So this is a second copy, and a second copy needs a detector. */
        .prose .callout { border-left: 4px solid; padding: .75rem 1rem; margin: 1.25rem 0;
          border-radius: 0 4px 4px 0; }
        .prose .callout > :first-child { margin-top: 0; }
        .prose .callout > :last-child { margin-bottom: 0; }
        .prose .callout-note { border-color: #1d4ed8; background: #eff6ff; }
        .prose .callout-warning { border-color: #c2410c; background: #fff7ed; }
        .prose .callout-danger { border-color: #b91c1c; background: #fef2f2; }

        .prose .tableWrapper { overflow-x: auto; margin: 1.25rem 0; }
        /* ⚠️ No table-layout: fixed. Tiptap emits a <colgroup> carrying inline
           min-widths even with resizable off, and fixed layout plus those
           columns collapses the cells. Found by rendering a real editor rather
           than the markup I had assumed from reading the extension. */
        .prose table { border-collapse: collapse; width: 100%; }
        .prose th, .prose td { border: 1px solid #ddd; padding: .4rem .6rem;
          text-align: left; vertical-align: top; }
        .prose th { background: #f5f5f5; font-weight: 600; }
        /* ⛔ An EMPTY cell has no content and so no height. A table is entirely
           empty at the exact moment I most need to see that it arrived. */
        .prose th, .prose td { min-width: 3rem; }
        .prose th > p, .prose td > p { margin: 0; min-height: 1.2em; }
        /* Tiptap marks the cells of a selection. With no rule, selecting cells
           looks identical to selecting nothing. */
        .prose .selectedCell { background: #dbeafe; }

        /* ⛔ In the EDITOR, Details is not <details>/<summary>. Its node view
           builds a <div data-type="details"> containing a <button> and a div,
           and the default renderToggleButton sets only an aria-label - so the
           button has NO text. The .admin button rule then painted it a solid black
           rectangle with nothing in it. That was the whole of "callout and
           collapsible do not show anything".

           ⚠️ The published page really does get <details>/<summary>, which is
           why post.css styles those and this styles neither. Two different DOMs
           for one feature; the editor's is the one nobody had looked at. */
        .prose [data-type="details"] { margin: 1.25rem 0; border: 1px solid #e5e5e5;
          border-radius: 4px; padding: .5rem .75rem; display: flex; gap: .5rem;
          align-items: flex-start; }
        .admin .prose [data-type="details"] > button { flex: 0 0 auto; background: none;
          border: 0; padding: 0; margin: .15rem 0 0; color: #555; cursor: pointer;
          font: inherit; line-height: 1; width: 1rem; }
        .admin .prose [data-type="details"] > button::before { content: "\\25B8"; display: block;
          transition: transform .12s ease; }
        .admin .prose [data-type="details"].is-open > button::before { transform: rotate(90deg); }
        .prose [data-type="details"] > div { flex: 1 1 auto; min-width: 0; }
        /* ⛔ A real <summary>, not div[data-type="detailsSummary"]. I wrote the
           data-attribute selector first, from the extension source, and the
           editor's actual DOM says otherwise. */
        .prose [data-type="details"] summary { font-weight: 600; display: block;
          list-style: none; }
        .prose [data-type="details"] summary::-webkit-details-marker { display: none; }
        .prose [data-type="detailsContent"] { margin-top: .4rem; }

        /* ⭐ #145. The recovery path is an ALTERNATIVE, not a footnote. It
           used to be a .9rem #666 inline link under the sign-in button, and I
           went looking for it with the printed codes in my hand and did not find
           it. The one moment it is needed is the moment I cannot sign in. */
        .otherway { margin-top: 2.5rem; padding-top: 1.5rem; border-top: 1px solid #e6e6e6; }
        .otherway h2 { font-size: 1rem; margin: 0 0 .4rem; }
        .otherway p { color: #555; font-size: .9rem; margin: 0 0 1rem; }
        .otherway p.meta { margin-top: 1rem; margin-bottom: 0; }
        .otherway .row { display: flex; gap: .6rem; flex-wrap: wrap; }

        .admin label { display: block; font-size: .85rem; color: #444; margin-bottom: .3rem; }
        /* ⭐ #212 - the pin checkbox.
           ⛔ The .admin input rule up at the top is width:100% with padding, a
           border and a margin, and it applies to EVERY input including this one -
           which turns a checkbox into a full-width rounded box with a tick lost
           inside it. The reset is not cosmetic; without it the control is unusable,
           and jsdom resolves enough of the cascade to assert the reset SURVIVES
           rather than merely that it is written down. */
        .admin label.check { display: flex; align-items: center; gap: .5rem;
          margin-bottom: .25rem; cursor: pointer; }
        .admin label.check input[type="checkbox"] { width: auto; flex: 0 0 auto;
          margin: 0; padding: 0; }
        .admin .hint { display: block; font-size: .78rem; color: #666;
          margin-bottom: .9rem; }
        /* #217 - tags. The preview reads back what Publish will save; a chip that
           JOINS an existing tag is told apart from a new one by its border, not
           by colour alone. */
        .admin .tagpreview { display: flex; flex-wrap: wrap; gap: .35rem;
          margin: -.5rem 0 .6rem; }
        .admin .tagpreview.error { color: #b91c1c; font-size: .85rem; }
        .admin .tagsuggest { display: flex; flex-wrap: wrap; align-items: baseline;
          gap: .35rem; margin-bottom: .9rem; }
        .admin .tagsuggest .hint { display: inline; margin: 0 .2rem 0 0; }
        .admin .tagchip { display: inline-block; font-size: .8rem; padding: .15rem .55rem;
          border-radius: 999px; border: 1px solid #c8c8c8; background: #f6f6f5;
          color: #1c1c1c; }
        .admin button.tagchip { cursor: pointer; width: auto; }
        /* #304. The chosen category: filled AND ticked, so it does not rest on colour. */
        .admin button.tagchip[aria-pressed="true"] { background: #1c1c1c; color: #fff;
          border-color: #1c1c1c; }
        .admin button.tagchip[aria-pressed="true"]::before { content: "✓ "; }
        .admin .tagchip.existing { border-color: #1c1c1c; }
        .admin .tagchip.new { border-style: dashed; }
        .admin .tagchip small { color: #666; }
        .actions { display: flex; gap: .6rem; margin-top: 1.25rem; }
        .admin button.secondary { background: #fff; color: #1c1c1c; }

        /* ⛔ Rendered only inside the (signed-in) group, never on the 404 that
           an invalid cookie produces. See AdminNav.tsx. */
        .adminnav { display: flex; gap: .25rem; margin: -1rem 0 2rem; flex-wrap: wrap;
          border-bottom: 1px solid #e6e6e6; padding-bottom: .6rem; }
        .adminnav a { font-size: .9rem; text-decoration: none; color: #555;
          padding: .35rem .7rem; border-radius: 6px; }
        .adminnav a:hover { background: #f2f2f2; color: #1c1c1c; }
        .adminnav a.on { background: #1c1c1c; color: #fff; font-weight: 600; }

        /* Issue #82 - the filter, the search box and the result line. */
        .filters { display: flex; gap: .3rem; flex-wrap: wrap; margin: 1.5rem 0 1rem; }
        .filters a { font-size: .85rem; text-decoration: none; color: #444;
          padding: .3rem .65rem; border: 1px solid #ddd; border-radius: 999px; }
        .filters a:hover { background: #f4f4f4; }
        .filters a.on { background: #1c1c1c; color: #fff; border-color: #1c1c1c; }
        .filters .count { opacity: .6; margin-left: .15rem; font-variant-numeric: tabular-nums; }

        .searchbar { display: flex; gap: .5rem; align-items: center; margin: 0 0 .75rem; }
        .admin .searchbar input[type="search"] { margin: 0; flex: 1 1 12rem; width: auto; }
        .searchbar button { padding: .5rem .9rem; }
        .searchbar a { font-size: .85rem; color: #555; }
        .resultline { color: #666; font-size: .85rem; margin: 0 0 .5rem; }

        /* Visible to a screen reader, not on screen. The search input needs a
           label; a placeholder is not one. */
        /* ⚠️ ONE rule, and it names .admin input as well: .admin input is width:100%
           with padding, more specific than a bare class, and it was winning — the
           hidden file inputs (the toolbar's image picker, #246's markdown import) were
           full-width boxes hung off the right edge, making the Write page 1272px wide
           in a 985px window. There were two of these rules, too, so neither was tested. */
        .visually-hidden, .admin input.visually-hidden { position: absolute; width: 1px;
          height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0);
          white-space: nowrap; border: 0; }

        /* ⭐ #306 - filters, sort, and changing several posts at once. */
        .searchbar { flex-wrap: wrap; }
        .pickers { flex: 1 0 100%; display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
        .pickers select, .bulkbar select { font: inherit; font-size: .85rem; padding: .4rem .5rem;
          border: 1px solid #bbb; border-radius: 8px; background: #fff; max-width: 12rem; }
        .admin .pickers button { padding: .4rem .9rem; font-size: .85rem; }
        .bulkbar { position: sticky; top: 0; z-index: 2; background: #fff; padding: .6rem 0;
          border-bottom: 1px solid #e6e6e6; font-size: .88rem; }
        .bulkbar .row { min-height: 2.4rem; }
        .admin .bulkbar input[type="text"] { flex: 1 1 12rem; width: auto; margin: 0; padding: .4rem .6rem; }
        .admin .bulkbar button:not(.tagchip):not(.linkish) { padding: .4rem .9rem; font-size: .85rem; }
        .admin .bulkbar .tagsuggest { margin: .5rem 0 0; max-height: 6rem; overflow-y: auto; }
        .bulkbar .msg { margin-top: .5rem; }
        /* ⚠️ The .admin input rule makes every input a full-width box, checkboxes too (#212). */
        .admin .postlist input[type="checkbox"] { width: 1.05rem; height: 1.05rem; margin: 0;
          padding: 0; flex: 0 0 auto; }

        ul.postlist { list-style: none; padding: 0; margin: 2rem 0 0; }
        ul.postlist li { padding: 1rem 0; border-top: 1px solid #e6e6e6; }
        ul.postlist li:last-child { border-bottom: 1px solid #e6e6e6; }
        .row { display: flex; gap: .6rem; align-items: center; flex-wrap: wrap; }

        /* ⛔ Issue #84. FIXED columns, not flex - that is the whole fix.
           Measured before: Archive on a draft row started at x=260, the exact
           pixels where View sits on the published row above it. Slot ORDER
           alone does not fix that, because "Unpublish" is wider than a
           placeholder and everything after it shifts. Fixed columns mean the
           same pixels mean the same thing on every row. */
        .row.actions { display: grid; grid-template-columns: 3.25rem 3.5rem 8.5rem 6rem 7.5rem;
          align-items: center; margin-top: .5rem; font-size: .88rem; }
        .row.actions .slot { min-width: 0; }
        /* Not focusable, not clickable - a tab stop that does nothing is its
           own small trap. */
        .slot-empty { color: #c8c8c8; user-select: none; }
        /* The destructive slot is separated, so it never reads as one of the
           safe ones. */
        .row.actions .slot.destructive { border-left: 1px solid #e6e6e6; padding-left: .9rem; }
        .row.actions .msg.inline { grid-column: 1 / -1; margin: .4rem 0 0; }
        /* ⛔ #144. The permanent delete confirms in the row, full width, naming
           the post. A browser confirm() is dismissed by habit and this is the
           one action on this page with no way back. */
        .confirm-delete { grid-column: 1 / -1; margin: .6rem 0 .2rem; padding: .7rem .9rem;
          border: 1px solid #d9a5a5; border-left: 3px solid #8a1f1f; border-radius: 6px;
          background: #fdf3f3; }
        .confirm-delete p { margin: 0 0 .6rem; font-size: .88rem; color: #6b1a1a; }
        .confirm-delete .row { display: flex; gap: .5rem; flex-wrap: wrap; }
        .admin .confirm-delete button { padding: .4rem .8rem; font-size: .85rem; }

        @media (max-width: 30rem) {
          /* ⚠️ Below this the fixed grid would overflow the container. One row
             is read at a time on a phone, so alignment across rows matters
             less than the row fitting at all - but the ORDER is unchanged. */
          .row.actions { grid-template-columns: repeat(5, max-content); gap: .7rem; }
          .row.actions .slot.destructive { padding-left: .5rem; }
        }
        .badge { font-size: .7rem; text-transform: uppercase; letter-spacing: .06em;
          padding: .15rem .45rem; border-radius: 4px; font-weight: 600; }
        .badge.draft { background: #fff3cd; color: #7a5b00; }
        .badge.published { background: #e9f6ec; color: #1d6b2f; }
        .badge.archived { background: #ececec; color: #555; }
        .badge.scheduled { background: #e5efff; color: #1d4b8f; }
        .badge.private { background: #efe5ff; color: #5a2a94; }
        .admin button.linkish.danger { color: #8a1f1f; }
        .msg.inline { display: inline; margin: 0 0 0 .5rem; padding: .1rem .4rem; }

        .langlabel { font-size: .78rem; color: #666; }
        .admin select.lang { font: inherit; font-size: .82rem; padding: .25rem .4rem;
          border: 1px solid #ccc; border-radius: 6px; background: #fff; }
        .langwarn { font-size: .78rem; color: #8a5b00; background: #fff3cd;
          padding: .2rem .45rem; border-radius: 4px; }

        /* ⛔ #184 - the reference is DOCKED TO THE BOTTOM, not beside the
           editor. #147's column was minmax(0, 1fr) 17rem inside a 52rem page,
           so it took roughly a third of the width I write in on every post
           whether I was reading it or not - and the toggle hid the body while
           the track stayed, so collapsing gave nothing back.
           ⭐ Fixed means it is not in the layout at all, which is the only way
           the writing column actually gets the width back. */
        .guide { position: fixed; left: 0; right: 0; bottom: 0; z-index: 30;
          display: flex; flex-direction: column; font-size: .88rem;
          background: #fff; border-top: 1px solid #ccc;
          box-shadow: 0 -2px 8px rgba(0,0,0,.08); }
        /* ⛔ #300. ABOVE the toolbar (20), because the post form puts five fields
           above the editor and so on an ordinary window the toolbar starts under
           this strip - and at 10 it was painted over it.
           ⚠️ But a transient panel I just opened must still win over a permanent
           strip, and the panels live INSIDE the toolbar's stacking context, so
           they can only ever be as high as the toolbar is. So the strip drops
           below the toolbar exactly while a panel exists - they are rendered only
           when open. Every absolutely-positioned .toolbar child must be named in
           this :has(); the test derives the list from this file. */
        body:has(.toolbar :is(.emojigrid, .imageform, .mathform)) .guide { z-index: 10; }
        .guidetoggle { display: flex; justify-content: space-between; align-items: center;
          width: 100%; margin: 0; padding: .5rem 1rem; border: 0; border-radius: 0;
          background: #fafafa; font: inherit; font-size: .85rem; color: #333;
          cursor: pointer; text-align: left; }
        .guidetoggle:hover { background: #f0f0f0; }
        /* ⛔ The publish buttons live at the bottom of this form, so the page
           reserves the strip's room rather than letting it sit on top of them.
           The open height is the panel's max-height plus the bar. */
        .admin main.wide { padding-bottom: 3rem; }
        body.guide-open .admin main.wide { padding-bottom: calc(40vh + 3rem); }
        .refentry { display: block; margin-bottom: .9rem; padding-bottom: .9rem;
          border-bottom: 1px solid #f0f0f0; }
        .refentry:last-child { border-bottom: 0; }
        .guidebody dl .refentry dt { font-weight: 600; }
        .refshortcut { margin: .1rem 0 .35rem !important; font-family: ui-monospace, Menlo, monospace;
          font-size: .8rem; color: #666; }
        /* ⛔ The example is rendered inside the .prose container on purpose, so the canvas
           rules style it. ⚠️ These three lines undo only the canvas's SIZING -
           a 22rem min-height per example would be absurd - and nothing about how
           the elements themselves look, which is the part being demonstrated. */
        .refexample { margin: 0 !important; padding: .4rem .55rem !important;
          min-height: 0 !important; font-size: .85rem !important; background: #fafafa;
          border: 1px solid #f0f0f0; border-radius: 4px; overflow-x: auto; }
        .refexample > :first-child { margin-top: 0; }
        .refexample > :last-child { margin-bottom: 0; }

        /* ⚠️ The strip is wide and short, so the entries TILE across it instead
           of running down a 17rem column. A tall list in a 40vh panel would be
           the same scrolling the column had. */
        .guidebody { max-height: 40vh; overflow-y: auto; padding: 1rem 1.1rem;
          background: #fafafa; border-top: 1px solid #eee; }
        .guidebody h3 { font-size: .8rem; text-transform: uppercase; letter-spacing: .06em;
          color: #666; margin: 0 0 .6rem; }
        .guidebody h3 + * { margin-top: 0; }
        .guidebody dl { display: grid; gap: .3rem 1.5rem; margin: 0 0 1.4rem;
          grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); }
        .guidebody dl > div { display: block; }
        .guidebody dt { color: #333; }
        /* ⭐ #231 - the maths crib. The latex is the thing to TYPE, so it is monospace and
           selectable, and the grid is tighter than the shortcut list because the entries
           are short. */
        .guidebody dl.mathscrib { grid-template-columns: auto 1fr; gap: .25rem 1rem; }
        .guidebody dl.mathscrib .cribentry { display: block; }
        .guidebody dl.mathscrib .cribentry dd { font-family: ui-monospace, Menlo, monospace;
          font-size: .82rem; color: #1c1c1c; user-select: all; }
        .guidebody dd { margin: 0; color: #666; font-family: ui-monospace, Menlo, monospace;
          font-size: .82rem; }
        .guidebody ul { margin: 0 0 .9rem; padding-left: 1.2rem; color: #666; }
        .admin .msg.warn { background: #fff3cd; color: #7a5b00; }
        .admin .msg.warn p { margin: .2rem 0; }
        /* #302 - the local copy's status. The failure is red because it is the one
           case where closing the tab loses the work. */
        .admin .localcopy { margin: .75rem 0 0; }
        .admin .localcopy.error { color: #b91c1c; font-size: .85rem; }
        .admin .msg.recovered { margin: 0 0 1.25rem; }
        /* #318 - scheduling. The input is a datetime-local, not full width. */
        .admin .schedule { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; margin: .75rem 0 0; }
        .admin .schedule input { width: auto; margin: 0; }
        .admin .schedule label { margin: 0; }
        .admin .scheduled-note { margin: .75rem 0 0; }
        .admin .keepprivate { margin: 1rem 0 0; padding: .9rem 1rem; border: 1px solid #d8c8f0; border-radius: 8px; }
        .admin .keepprivate p { margin: .5rem 0 0; }
        .admin .keepprivate .schedule { margin-top: .5rem; }
        /* #317 - history. <ins>/<del> carry the meaning; the colours repeat it. Text stays
           dark on a pale wash so both read at body size. */
        .revisions .diff { white-space: pre-wrap; line-height: 1.7; padding: .8rem 1rem;
          border: 1px solid #e6e6e6; border-radius: 8px; background: #fff; }
        .revisions ins { background: #dcfce7; color: #14532d; text-decoration: none; }
        .revisions del { background: #fee2e2; color: #7f1d1d; }
        .revisions .revlist { border-collapse: collapse; width: 100%; font-size: .9rem; margin-top: 1rem; }
        .revisions .revlist th, .revisions .revlist td { text-align: left; padding: .35rem .5rem; border-top: 1px solid #eee; }
        .revisions .revlist tr[aria-current] { background: #f3f4f6; }
        .revisions .compare { margin: 1rem 0 1.5rem; }
        .preview { margin-top: 1.5rem; }
        /* ⭐ #233. The light/dark switch above the preview frame. ⚠️ The buttons reuse
           .tb from the toolbar, so they already have the on-state; this row only needs
           spacing and a bit of separation from the frame below it. */
        .preview .row.previewtheme { display: flex; gap: .3rem; align-items: center;
          margin: .75rem 0 .4rem; }
        /* ⭐ #141 - an iframe now, so the published stylesheet applies to the
           preview without reaching the admin UI around it. Its height is set
           inline from its own content; everything inside it is the reader's
           css, not this file's. */
        iframe.preview-body { display: block; width: 100%; border: 1px solid #ddd;
          border-radius: 10px; margin-top: .9rem; background: #fff; }

        .doc-json { margin-top: 1.5rem; font-size: .85rem; }
        .doc-json summary { cursor: pointer; color: #555; }
        .doc-json pre { background: #f7f7f7; padding: .8rem; border-radius: 8px;
          overflow-x: auto; max-height: 20rem; }

        /* ⭐ #287 - stats. The bars are classes, 0..20 in steps of 5%, never inline styles. */
        .statgrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
          gap: .8rem; margin: 1.5rem 0 .5rem; }
        .statgrid div { border: 1px solid #e6e6e6; border-radius: 8px; padding: .7rem .9rem; }
        .statgrid dt { font-size: .78rem; color: #555; }
        .statgrid dd { margin: .2rem 0 0; font-size: 1.4rem; font-weight: 600; }
        .stats table { border-collapse: collapse; width: 100%; font-size: .9rem; }
        .stats th, .stats td { text-align: left; padding: .35rem .5rem; border-top: 1px solid #eee; }
        .stats td:nth-child(2), .stats td:nth-child(3) { font-variant-numeric: tabular-nums; }
        .stats .bar { display: block; height: .6rem; border-radius: 3px; background: #1d4ed8; }
        .stats .bar-0 { width: 0%; }
        .stats .bar-1 { width: 5%; }
        .stats .bar-2 { width: 10%; }
        .stats .bar-3 { width: 15%; }
        .stats .bar-4 { width: 20%; }
        .stats .bar-5 { width: 25%; }
        .stats .bar-6 { width: 30%; }
        .stats .bar-7 { width: 35%; }
        .stats .bar-8 { width: 40%; }
        .stats .bar-9 { width: 45%; }
        .stats .bar-10 { width: 50%; }
        .stats .bar-11 { width: 55%; }
        .stats .bar-12 { width: 60%; }
        .stats .bar-13 { width: 65%; }
        .stats .bar-14 { width: 70%; }
        .stats .bar-15 { width: 75%; }
        .stats .bar-16 { width: 80%; }
        .stats .bar-17 { width: 85%; }
        .stats .bar-18 { width: 90%; }
        .stats .bar-19 { width: 95%; }
        .stats .bar-20 { width: 100%; }

        /* #291 - analytics. The one data colour is the stats bar's #1d4ed8, run
           through the palette validator against this light surface. Text never
           wears it: ticks and labels are ink. Grid is a hairline, recessive. */
        .analytics .chart { margin: .5rem 0 1rem; }
        .analytics .chart svg { display: block; width: 100%; height: auto; }
        .analytics .chart .grid { stroke: #ececec; stroke-width: 1; }
        .analytics .chart .tick { fill: #666; font-size: 11px; }
        .analytics .chart .mark { fill: #1d4ed8; }
        .analytics .chart .hit { fill: transparent; }
        .analytics .chart .day:hover .hit { fill: #f3f4f6; }
        .analytics .chart .day:hover .mark { fill: #1e3a8a; }
        .analytics .astable summary { cursor: pointer; color: #555; font-size: .85rem; }
        /* The bars are a percentage of THEIR cell, and a long post title squeezed
           that cell to nothing - seen in the first screenshot: no bars at all on
           Top posts. So the bar column gets a fixed share. */
        .analytics table.ranked td:last-child { width: 30%; }
        .analytics table.ranked td:nth-child(2) { width: 4.5rem; }
        .analytics .statgrid .alarm { border-color: #b45309; background: #fff7ed; }
        .analytics .control-ok { color: #1d6b2f; }
        .analytics .filters a[aria-current="page"] { background: #111; color: #fff; }

        /* ⭐ #246 - markdown in and out, above the editor. */
        .markdowntools { display: flex; flex-wrap: wrap; gap: .5rem; align-items: flex-start;
          margin: 1rem 0 .5rem; }
        .markdowntools .msg { flex: 1 0 100%; margin-top: .25rem; }
        .markdowntools .msg p { margin: .15rem 0; }

        /* ⭐ #245 - an embed in the editor is its url in a box; the card is made at
           publish, so the editor never contacts the linked site. */
        .prose figure.embed-editor { margin: 1rem 0; padding: .7rem .9rem; border: 1px dashed #9aa;
          border-radius: 8px; background: #f7f9fa; }
        .prose figure.embed-editor .embed-editor-label { display: block; font-size: .72rem;
          text-transform: uppercase; letter-spacing: .06em; color: #555; }
        .prose figure.embed-editor .embed-editor-url { display: block; overflow-wrap: anywhere; }
        .prose figure.embed-editor.ProseMirror-selectednode { outline: 2px solid #1d4ed8; outline-offset: 2px; }

        /* ⭐ #218 - folders. The list, the new-folder form, and the editor. */
        ul.folderlist { list-style: none; padding: 0; margin: 1.5rem 0 2rem; }
        ul.folderlist li { display: flex; gap: 1rem; justify-content: space-between;
          align-items: baseline; padding: .8rem 0; border-top: 1px solid #e6e6e6; }
        ul.folderlist .meta { color: #555; font-size: .85rem; }
        .newfolder label, .foldereditor label { display: block; font-weight: 600;
          margin: 1rem 0 .3rem; }
        .foldereditor textarea { font: inherit; width: 100%; padding: .6rem .7rem;
          border: 1px solid #bbb; border-radius: 8px; margin-bottom: .6rem; }
        .newfolder .hint, .foldereditor .hint { color: #555; font-size: .85rem; margin: -.4rem 0 .9rem; }
        .newfolder .hint.error { color: #8a1f1f; }
        /* ⚠️ The number is a span in the markup, not the list marker. A marker is
           drawn OUTSIDE the li, and the first version of this clipped every one of
           them away with an overflow rule - a numbered list with no numbers. */
        ol.foldermembers { list-style: none; padding: 0; margin: 0 0 1rem; }
        ol.foldermembers li { display: flex; gap: .7rem; align-items: center;
          padding: .45rem 0; border-top: 1px solid #e6e6e6; }
        ol.foldermembers .pos { flex: 0 0 1.6rem; text-align: right; color: #555;
          font-variant-numeric: tabular-nums; }
        ol.foldermembers .title { flex: 1 1 auto; min-width: 0; }
        ol.foldermembers .row { flex: 0 0 auto; gap: .35rem; }
        ol.foldermembers button.secondary { padding: .2rem .55rem; }
        .foldereditor .addpost { margin: .5rem 0 1.5rem; }
        .foldereditor select { font: inherit; padding: .5rem; border: 1px solid #bbb;
          border-radius: 8px; max-width: 100%; }
      `;
