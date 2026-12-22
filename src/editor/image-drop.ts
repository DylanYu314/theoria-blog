import FileHandler from '@tiptap/extension-file-handler';
import type { Editor } from '@tiptap/core';
import { DEFAULT_IMAGE_SIZE } from './blog-image';
import { dispatchUploadError, isUploadableImage, uploadImage } from './upload-image';
// ⛔ upload-limits, not upload — see upload-limits.ts.
import { UPLOAD_TYPES } from '@/media/upload-limits';

/**
 * Drag-and-drop and paste. Issue #112's usability half.
 *
 * ⛔ CONFIGURED SEPARATELY FROM THE SCHEMA, and registered only by the client
 * editor — never in `extensions.ts`. It imports the upload flow, which calls
 * `fetch` against admin routes; the server renderer has no business importing
 * any of that, and the bundle-boundary test asserts it cannot.
 *
 * ⚠️ §2.4's acceptance test is inserting an image while writing WITHOUT reading
 * the documentation. Dropping a file on the page is what I would try first, so
 * it has to be the thing that works.
 */
export const ImageDrop = FileHandler.configure({
  allowedMimeTypes: Object.keys(UPLOAD_TYPES),

  onDrop: (editor, files, pos) => {
    void handle(editor, files, pos);
  },

  onPaste: (editor, files) => {
    void handle(editor, files);
  },
});

async function handle(editor: Editor, files: File[], pos?: number): Promise<void> {
  /**
   * ⚠️ SEQUENTIAL, not Promise.all. Four images dropped at once would be four
   * concurrent uploads and four concurrent variant jobs in a 384 MB container —
   * the same reasoning as `sharp.concurrency(1)`.
   */
  for (const file of files) {
    if (!isUploadableImage(file)) continue;
    try {
      const uploaded = await uploadImage(file);
      const chain = editor.chain().focus();
      const content = {
        type: 'blogImage',
        attrs: { ...uploaded, alt: '', caption: '', size: DEFAULT_IMAGE_SIZE },
      };
      if (typeof pos === 'number') chain.insertContentAt(pos, content).run();
      else chain.insertContent(content).run();
    } catch (caught) {
      /**
       * ⛔ #180. REPORTED, not rethrown — and not for the reason the old comment
       * here gave.
       *
       * ⚠️ That comment said a throw would leave ProseMirror mid-transaction and
       * the editor would stop taking input. I measured it: with this catch
       * rethrowing, the editor still accepted typed text, and so did one that
       * threw straight out of `handleDrop`. No transaction is open at either
       * point — the upload is awaited long after the drop event is over.
       *
       * ⛔ The real cost of throwing is quieter and worse: `onDrop` calls this
       * with `void`, so the throw becomes an unhandled promise REJECTION — a
       * line in a console I am not looking at. That is the silence this issue is
       * about, so the failure is announced on the toolbar's own message area
       * instead (see upload-image.ts), where the button path already puts it.
       *
       * ⛔ AND THE LOOP CARRIES ON. This was a `break`, so dropping three files
       * where the middle one failed silently abandoned the third as well — a
       * second bug hiding inside the first.
       */
      dispatchUploadError(caught, file);
    }
  }
}
