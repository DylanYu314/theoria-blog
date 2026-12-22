// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { importMarkdown, markdownFile } from '../src/editor/MarkdownTools';

/**
 * ⭐ #246. The way in and out, through the real post form: a file chosen in the
 * import button really replaces the editor and reaches Publish; the download is the
 * file the form's document makes, and says what it dropped.
 */

const publishAction = vi.fn<(input: Record<string, unknown>) => Promise<unknown>>(async () => ({
  ok: true, id: 'p1', slug: 'a-post', status: 'draft', url: '/posts/a-post', purgeFailures: [],
}));
vi.mock('@/app/(admin)/admin/(signed-in)/posts/actions', () => ({
  publishAction: (input: Record<string, unknown>) => publishAction(input),
}));

let root: Root | undefined;
let downloaded: { name: string; text: string } | null = null;

beforeEach(() => {
  downloaded = null;
  // ⚠️ jsdom has no object urls; capture the Blob the button makes instead.
  (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (blob: Blob) => {
    void blob.text().then((text) => downloaded && (downloaded.text = text));
    downloaded = { name: '', text: '' };
    return 'blob:x';
  };
  (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (downloaded) downloaded.name = this.download;
  });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  publishAction.mockClear();
  vi.restoreAllMocks();
});

async function mountNewPost() {
  const { PostForm } = await import('../src/editor/PostForm');
  const host = document.createElement('div');
  host.className = 'admin';
  document.body.appendChild(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => {
    root = createRoot(host);
    root.render(<PostForm />);
  });
  return host;
}

async function chooseFile(host: HTMLElement, name: string, text: string) {
  const input = host.querySelector<HTMLInputElement>('.markdowntools input[type="file"]')!;
  const file = new File([text], name, { type: 'text/markdown' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
  });
}

const button = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text)!;

describe('importing a file', () => {
  it('replaces the editor, fills an empty title from the # heading, and that is what Publish sends', async () => {
    const host = await mountNewPost();
    await chooseFile(host, 'notes.md', '# Notes on SQLite\n\nThe **WAL** file.\n\n> [!WARNING]\n> Back it up.\n');
    expect(host.querySelector<HTMLInputElement>('#title')!.value).toBe('Notes on SQLite');
    expect(host.querySelector('.ProseMirror')?.textContent).toContain('The WAL file.');
    expect(host.querySelector('.ProseMirror aside[data-kind="warning"]')).not.toBeNull();

    await act(async () => button(host, 'Save as draft').click());
    const sent = publishAction.mock.calls[0]![0] as { title: string; docJson: string };
    expect(sent.title).toBe('Notes on SQLite');
    expect(sent.docJson).toContain('"type":"callout"');
    expect(sent.docJson).not.toContain('Notes on SQLite');
  });

  it('says what it left out', async () => {
    const host = await mountNewPost();
    await chooseFile(host, 'x.md', '![x](https://tracker.example/p.gif)\n\nText.\n');
    expect(host.querySelector('.markdowntools .msg')?.textContent).toContain('Not imported: the image https://tracker.example/p.gif');
  });
});

describe('downloading', () => {
  it('names the file after the slug, starts with the title, and says what was dropped', async () => {
    const host = await mountNewPost();
    await chooseFile(host, 'notes.md', '# Notes on SQLite\n\nPlain words.\n');
    await act(async () => {
      button(host, 'Download as markdown').click();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(downloaded).toEqual({ name: 'notes-on-sqlite.md', text: '# Notes on SQLite\n\nPlain words.\n' });
    expect(host.querySelector('.markdowntools .msg')?.textContent).toContain('Everything in the post is in the file.');
  });
});

describe('the file is the round trip', () => {
  it('importMarkdown then markdownFile gives back the same file, title included', () => {
    const file = '# A post\n\nWith $x$ and a [link](https://example.org/).\n';
    const imported = importMarkdown(file);
    expect(markdownFile(imported.title ?? '', imported.doc).text).toBe(file);
  });
});
