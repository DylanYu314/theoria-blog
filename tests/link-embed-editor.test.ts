// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { editorExtensions } from '../src/editor/extensions';
import { embeddableUrl } from '../src/editor/link-embed';

/**
 * ⭐ #245. The way in: a url pasted alone on an empty line becomes an embed, and
 * nothing else does. ⚠️ The paste carries real `text/plain` clipboard data, which is
 * what the handler reads in a browser — a test that pasted HTML would never reach it.
 */

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  document.body.innerHTML = '';
});

function mount(content: string): Editor {
  const element = document.createElement('div');
  document.body.appendChild(element);
  editor = new Editor({ element, extensions: editorExtensions, content });
  return editor;
}

function pasteText(e: Editor, text: string): void {
  const event = new Event('paste') as ClipboardEvent;
  Object.defineProperty(event, 'clipboardData', { value: { getData: (type: string) => (type === 'text/plain' ? text : ''), types: ['text/plain'] } });
  e.view.pasteText(text, event);
}

const types = (e: Editor) => (e.getJSON().content ?? []).map((n) => n.type);

describe('pasting', () => {
  it('a url alone, into an empty paragraph, becomes an embed holding that url', () => {
    const e = mount('<p></p>');
    pasteText(e, '  https://youtu.be/dQw4w9WgXcQ  ');
    expect(e.getJSON().content?.[0]).toEqual({ type: 'linkEmbed', attrs: { url: 'https://youtu.be/dQw4w9WgXcQ' } });
  });

  /** ⛔ The other direction: "on its own line" is the rule, so a sentence keeps its link. */
  it('a url pasted into a sentence stays in the sentence', () => {
    const e = mount('<p>See </p>');
    e.commands.setTextSelection(5);
    pasteText(e, 'https://example.org/');
    expect(types(e)).toEqual(['paragraph']);
    expect(e.getText()).toContain('https://example.org/');
  });

  it.each(['two words', 'https://example.org/ and more', 'javascript:alert(1)', 'ftp://example.org/'])('%j is pasted as text, not an embed', (text) => {
    const e = mount('<p></p>');
    pasteText(e, text);
    expect(types(e)).not.toContain('linkEmbed');
  });
});

describe('the toolbar command', () => {
  it('inserts an embed for an http(s) url, and refuses anything else', () => {
    const e = mount('<p></p>');
    expect(e.commands.insertLinkEmbed('javascript:alert(1)')).toBe(false);
    expect(types(e)).not.toContain('linkEmbed');
    expect(e.commands.insertLinkEmbed('https://example.org/x')).toBe(true);
    expect(types(e)).toContain('linkEmbed');
  });

  it('the editor shows the url, so I can see what I embedded', () => {
    const e = mount('<p></p>');
    e.commands.insertLinkEmbed('https://example.org/x');
    expect(e.view.dom.querySelector('figure.embed-editor .embed-editor-url')?.textContent).toBe('https://example.org/x');
  });

  it('an embed reopened from the stored document comes back as an embed', () => {
    const e = mount('<p></p>');
    e.commands.setContent({ type: 'doc', content: [{ type: 'linkEmbed', attrs: { url: 'https://example.org/x' } }] });
    expect(e.getJSON().content?.[0]).toEqual({ type: 'linkEmbed', attrs: { url: 'https://example.org/x' } });
  });
});

describe('embeddableUrl', () => {
  it('normalises a url and refuses what is not one', () => {
    expect(embeddableUrl(' https://Example.org ')).toBe('https://example.org/');
    expect(embeddableUrl('data:text/html,x')).toBeNull();
    expect(embeddableUrl('')).toBeNull();
  });
});
