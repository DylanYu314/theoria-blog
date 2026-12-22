'use client';

import { useEditor, EditorContent } from '@tiptap/react';
import type { Editor, JSONContent } from '@tiptap/react';
import { useEffect } from 'react';
import { BlockMarks } from './block-marks';
import { editorExtensions } from './extensions';
/**
 * ⛔ Registered HERE, not in extensions.ts. It imports the upload flow, which
 * fetches admin routes — the server renderer must not pull any of that in, and
 * tests/client-bundle-boundary.test.ts asserts the shared schema stays clean.
 */
import { ImageDrop } from './image-drop';
import { Toolbar } from './Toolbar';
import { EditorStatus } from './EditorStatus';
import { EDITOR_ATTRIBUTES } from './editor-props';

/**
 * ⭐ Note what this file does NOT do: build its own extension list. It imports
 * the one in extensions.ts, which the server renderer imports too. A divergence
 * between them produces HTML I never saw, silently, and
 * tests/editor-extensions.test.ts asserts no module builds its own.
 */
export function PostEditor({
  initialContent,
  onChange,
  marks = false,
  readOnly = false,
  attributes,
  onEditor,
}: {
  initialContent?: JSONContent;
  onChange?: (doc: JSONContent) => void;
  /** ⭐ #347. Lets the review page put a class on a block (block-marks.ts). */
  marks?: boolean;
  /** ⭐ #347. The other side of the review: the same schema and the same look, nothing to press. */
  readOnly?: boolean;
  /** Over the usual ones: its language, its name. */
  attributes?: Record<string, string>;
  /** The editor itself once there is one, and null when it goes. */
  onEditor?: (editor: Editor | null) => void;
}) {
  const editor = useEditor({
    extensions: [...editorExtensions, ...(readOnly ? [] : [ImageDrop]), ...(marks ? [BlockMarks] : [])],
    editable: !readOnly,
    content: initialContent ?? { type: 'doc', content: [{ type: 'paragraph' }] },
    // ⛔ Required in Next. Without it the editor renders on the server, the
    // client re-renders differently, and React throws a hydration mismatch
    // that manifests as the editor simply not working.
    immediatelyRender: false,
    editorProps: {
      // ⭐ Shared with the canvas-styling test - see editor-props.ts.
      attributes: { ...EDITOR_ATTRIBUTES, ...attributes },
    },
    onUpdate: ({ editor: instance }) => onChange?.(instance.getJSON()),
  });

  useEffect(() => {
    onEditor?.(editor);
    return () => onEditor?.(null);
  }, [editor, onEditor]);

  if (!editor) return <div className="editor-shell">Loading the editor…</div>;

  if (readOnly) return <EditorContent editor={editor} />;

  return (
    <div className="editor-shell">
      <Toolbar editor={editor} />
      <EditorContent editor={editor} />
      {/* ⭐ #70. Uses the same word count publish does - see EditorStatus. */}
      <EditorStatus editor={editor} />
    </div>
  );
}
