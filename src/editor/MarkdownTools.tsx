'use client';

import { useRef, useState } from 'react';
import { generateJSON, getSchema } from '@tiptap/core';
import type { JSONContent } from '@tiptap/core';
import { Node as PMNode } from '@tiptap/pm/model';
import { editorExtensions } from './extensions';
import { fromMarkdown, splitTitle, toMarkdown } from './markdown';

/**
 * ⭐ #246. A markdown file in, and any post out as one — so my writing is never only
 * in this database.
 *
 * ⛔ Import goes through `generateJSON` with the editor's own extensions: the same
 * schema a paste goes through, so the file can bring in nothing the editor could not.
 * And export SAYS what markdown could not hold, under the button, every time.
 */

export function markdownFile(title: string, doc: JSONContent): { text: string; dropped: string[] } {
  const node = PMNode.fromJSON(getSchema(editorExtensions), doc);
  const { markdown, dropped } = toMarkdown(node);
  return { text: title.trim() ? `# ${title.trim()}\n\n${markdown}` : markdown, dropped };
}

export function importMarkdown(text: string): { title: string | null; doc: JSONContent; notes: string[] } {
  const { title, body } = splitTitle(text);
  const { html, notes } = fromMarkdown(body);
  return { title, doc: generateJSON(html, editorExtensions), notes };
}

export function MarkdownTools({
  title,
  slug,
  doc,
  onImport,
}: {
  title: string;
  slug: string;
  doc: JSONContent;
  onImport: (imported: { title: string | null; doc: JSONContent }) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ ok: boolean; lines: string[] } | null>(null);

  const isEmpty = (doc.content ?? []).every((node) => node.type === 'paragraph' && !node.content?.length);

  async function onFile(file: File) {
    const text = await file.text();
    if (!isEmpty && !window.confirm(`Replace what is in the editor with ${file.name}?`)) return;
    const imported = importMarkdown(text);
    onImport(imported);
    setMessage({
      ok: imported.notes.length === 0,
      lines: [`Imported ${file.name}.`, ...imported.notes.map((note) => `Not imported: ${note}.`)],
    });
  }

  function download() {
    const { text, dropped } = markdownFile(title, doc);
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${slug || 'post'}.md`;
    link.click();
    URL.revokeObjectURL(url);
    setMessage({
      ok: dropped.length === 0,
      lines: dropped.length
        ? ['Downloaded. Markdown has no way to say these, so they are not in the file:', ...dropped.map((d) => `· ${d}`)]
        : ['Downloaded. Everything in the post is in the file.'],
    });
  }

  return (
    <div className="markdowntools">
      <button type="button" className="secondary" onClick={() => fileInput.current?.click()}>
        Import markdown…
      </button>
      <input
        ref={fileInput}
        type="file"
        accept=".md,.markdown,text/markdown,text/plain"
        className="visually-hidden"
        aria-label="Markdown file to import"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void onFile(file);
        }}
      />
      <button type="button" className="secondary" onClick={download}>
        Download as markdown
      </button>
      {message && (
        <div className={message.ok ? 'msg ok' : 'msg err'} role="status">
          {message.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
    </div>
  );
}
