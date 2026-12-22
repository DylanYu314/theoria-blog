'use client';

import type { Editor } from '@tiptap/react';
import { countWords, extractPlainText } from '@/render/text';

/**
 * The live word and character count (#70).
 *
 * ⭐ It uses the SAME functions publish uses, on the same kind of input:
 * `editor.state.doc` is a ProseMirror node exactly like the one `renderPost`
 * walks. Being told 500 words while the published post says 480 is the kind of
 * small wrongness that makes a tool feel untrustworthy, and one implementation
 * is the only way they cannot drift.
 *
 * ⚠️ Recomputed on render rather than memoised. The editor re-renders on each
 * transaction and the walk is over a document already capped at 20 000 nodes by
 * the publish size gate - and a stale count is worse than a cheap one.
 */
export function EditorStatus({ editor }: { editor: Editor }) {
  const plain = extractPlainText(editor.state.doc);
  const words = countWords(plain);
  const characters = plain.length;

  return (
    <p className="editorstatus" aria-live="polite">
      <span>
        {words} {words === 1 ? 'word' : 'words'}
      </span>
      {' · '}
      <span>
        {characters} {characters === 1 ? 'character' : 'characters'}
      </span>
    </p>
  );
}
