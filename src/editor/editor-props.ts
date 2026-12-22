/**
 * ⭐ The attributes Tiptap puts on the editable element itself.
 *
 * ⛔ Shared with the canvas-styling test, so the test styles the same element
 * the app styles. `class: 'prose'` is not on a wrapper - Tiptap writes it onto
 * the contenteditable div - and a test that wrapped the editor in its own
 * `.prose` div would be asserting against a DOM the app never builds.
 *
 * ⚠️ That is the same gap that hid #142: a fixture I typed rather than one the
 * system produces. The real DOM disagreed with the extension source I had read
 * in two places - the details summary is a <summary>, not a div, and the table
 * arrives carrying inline min-widths.
 */
export const EDITOR_ATTRIBUTES = {
  class: 'prose',
  'aria-label': 'Post body',
} as const;
