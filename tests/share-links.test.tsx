// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { ShareLinks, shareTargets } from '../src/app/(public)/ShareLinks';
import { contactsIn } from '../src/guards/privacy';

/** ⭐ #286. Sharing a post sends nothing anywhere until the reader clicks. */

const URL_ = 'https://blog.yoursite.example/posts/notes-on-sqlite';
const TITLE = 'Notes on SQLite: "WAL" & you';

describe('each link carries the canonical url and the title, intact', () => {
  for (const target of shareTargets(URL_, TITLE)) {
    it(target.label, () => {
      const decoded = decodeURIComponent(target.href);
      expect(decoded).toContain(URL_);
      if (target.label !== 'LinkedIn') expect(decoded).toContain(TITLE);
      expect(decoded).not.toContain('?folder=');
    });
  }
});

/** ⛔ Guard 3's own scanner: links are not contacts, and there is nothing else. */
it('the rendered links add no host a reader’s browser is sent to', () => {
  const html = renderToStaticMarkup(<ShareLinks url={URL_} title={TITLE} />);
  expect(contactsIn(html)).toEqual([]);
  // the control: the scanner does see a contact when there is one
  expect(contactsIn(`${html}<img src="https://tracker.example/p.gif">`)).toHaveLength(1);
});

describe('the buttons that need JavaScript appear only when the browser can do them', () => {
  let root: Root | undefined;
  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  async function mount() {
    const host = document.createElement('div');
    document.body.appendChild(host);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    await act(async () => {
      root = createRoot(host);
      root.render(<ShareLinks url={URL_} title={TITLE} />);
    });
    return host;
  }
  const buttons = (host: HTMLElement) => [...host.querySelectorAll('button')].map((b) => b.textContent);

  it('without navigator.share or a clipboard, there are no dead buttons', async () => {
    vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: undefined });
    expect(buttons(await mount())).toEqual([]);
  });

  it('copy link writes the canonical url — through a stub that is shown to bite', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    expect(navigator.clipboard.writeText).toBe(writeText); // the stub is what the code will reach
    const host = await mount();
    const copy = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Copy link')!;
    await act(async () => copy.click());
    expect(writeText).toHaveBeenCalledWith(URL_);
    expect(copy.textContent).toBe('Copied');
  });

  it('the share sheet gets the title and the canonical url', async () => {
    const share = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, share });
    const host = await mount();
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Share…')!.click());
    expect(share).toHaveBeenCalledWith({ title: TITLE, url: URL_ });
  });
});
