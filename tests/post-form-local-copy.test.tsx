// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import type { ExistingPost } from '../src/editor/PostForm';

/**
 * ⭐ #302, part 1, through the real form: what I type is kept in this browser until a
 * save the server accepted, and offered back when the post is opened again.
 *
 * ⛔ Every assertion reads the RESULT — what is in localStorage, what the inputs and
 * the editor show — not which function was called.
 */

const publishAction = vi.fn();
vi.mock('@/app/(admin)/admin/(signed-in)/posts/actions', () => ({
  publishAction: (...args: unknown[]) => publishAction(...args),
}));

const KEY = 'theoria:unsaved:p1';
const WAIT = 1000; // past LOCAL_COPY_DELAY_MS

const EXISTING: ExistingPost = {
  id: 'p1',
  slug: 'a-post',
  title: 'A post',
  summary: null,
  status: 'draft',
  pinned: false,
  tags: [],
  category: '',
  doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'saved words' }] }] },
  updatedAt: 1_000, // 1970: older than any copy written by these tests
};

let root: Root | undefined;
let host: HTMLElement;

beforeEach(() => {
  window.localStorage.clear();
  publishAction.mockReset();
  publishAction.mockResolvedValue({ ok: true, id: 'p1', slug: 'a-post', status: 'draft', url: '/', purgeFailures: [] });
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  window.localStorage.clear();
  vi.restoreAllMocks();
});

/** ⚠️ `null` for a new post: passing `undefined` would silently take the default. */
async function mount(existing: ExistingPost | null = EXISTING): Promise<HTMLElement> {
  const { PostForm } = await import('../src/editor/PostForm');
  host = document.createElement('div');
  host.className = 'admin';
  document.body.appendChild(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => {
    root = createRoot(host);
    root.render(<PostForm existing={existing ?? undefined} />);
  });
  return host;
}

function unmount(): void {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
}

function type(value: string, field = '#title'): void {
  const input = host.querySelector<HTMLInputElement>(field)!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function wait(ms: number): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function stored(): Record<string, unknown> | null {
  const raw = window.localStorage.getItem(KEY);
  return raw === null ? null : (JSON.parse(raw) as Record<string, unknown>);
}

function button(label: RegExp): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find((b) => label.test(b.textContent ?? ''));
  expect(found, `no button matching ${label}`).toBeDefined();
  return found as HTMLButtonElement;
}

async function click(label: RegExp): Promise<void> {
  await act(async () => {
    button(label).click();
  });
}

/** A copy as an earlier visit would have left it. */
function seedCopy(title: string, text: string, savedAt = Date.now()): void {
  window.localStorage.setItem(
    KEY,
    JSON.stringify({
      v: 1,
      savedAt,
      title,
      slug: 'a-post',
      slugTouched: true,
      summary: '',
      pinned: false,
      tagText: '',
      category: '',
      doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
    }),
  );
}

describe('⭐ what I type is kept', () => {
  it('a change is written to this browser, and the form says so', async () => {
    await mount();
    type('A better title');
    expect(stored(), 'written before the pause - the delay is not working').toBeNull();

    await wait(WAIT);
    expect(stored()?.title).toBe('A better title');
    expect(host.querySelector('.localcopy')?.textContent).toMatch(/a copy is kept in this browser/);
  });

  // ⛔ The empty control, and the code path that produced the emptiness: nothing typed
  // means not unsaved, not an early return on a broken storage.
  it('the control: opening a post and typing nothing writes nothing', async () => {
    await mount();
    await wait(WAIT);
    expect(stored()).toBeNull();
    expect(host.querySelector('.localcopy')).toBeNull();
    expect(browserWorks(), 'the storage itself is fine, so the emptiness is the rule').toBe(true);
  });

  it('⛔ hiding the page writes at once, without waiting for the pause', async () => {
    await mount();
    type('Typed, then switched tab');
    expect(stored(), 'the control: nothing written yet').toBeNull();

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    expect(stored()?.title).toBe('Typed, then switched tab');
  });

  it('⛔ leaving the form (a client-side navigation) writes at once', async () => {
    await mount();
    type('Typed, then clicked away');
    expect(stored()).toBeNull();
    unmount();
    expect(stored()?.title).toBe('Typed, then clicked away');
  });
});

describe('⭐ and offered back', () => {
  it('reopening shows the banner, and Restore puts it all back, editor included', async () => {
    seedCopy('The lost title', 'the lost paragraph');
    await mount();

    const banner = host.querySelector('.recovered');
    expect(banner?.textContent).toMatch(/Unsaved changes from .* were found/);
    expect(banner?.textContent).toContain('The lost title');
    // ⛔ Not applied on its own.
    expect(host.querySelector<HTMLInputElement>('#title')!.value).toBe('A post');

    await click(/Restore them/);
    expect(host.querySelector('.recovered')).toBeNull();
    expect(host.querySelector<HTMLInputElement>('#title')!.value).toBe('The lost title');
    expect(host.querySelector('.ProseMirror')?.textContent).toContain('the lost paragraph');
    expect(host.querySelector('.ProseMirror')?.textContent).not.toContain('saved words');
  });

  it('Discard removes the copy and keeps what was loaded', async () => {
    seedCopy('The lost title', 'the lost paragraph');
    await mount();
    await click(/Discard/);
    expect(host.querySelector('.recovered')).toBeNull();
    expect(stored()).toBeNull();
    expect(host.querySelector<HTMLInputElement>('#title')!.value).toBe('A post');
  });

  /**
   * ⛔ Typing before I answer must not overwrite the copy I have not looked at.
   * The control is the same typing AFTER answering, which must write.
   */
  it('⛔ while the banner waits, typing does not overwrite the copy', async () => {
    seedCopy('The lost title', 'the lost paragraph');
    await mount();
    type('Typed before choosing');
    await wait(WAIT);
    expect(stored()?.title).toBe('The lost title');

    await click(/Discard/);
    type('Typed after choosing');
    await wait(WAIT);
    expect(stored()?.title).toBe('Typed after choosing');
  });

  it('a copy identical to what loaded is not offered', async () => {
    seedCopy('A post', 'saved words');
    const copy = JSON.parse(window.localStorage.getItem(KEY)!) as Record<string, unknown>;
    copy.slugTouched = true; // what an existing post loads with
    window.localStorage.setItem(KEY, JSON.stringify(copy));
    await mount();
    expect(host.querySelector('.recovered')).toBeNull();

    // the control: change one word and it is offered
    unmount();
    seedCopy('A post', 'saved words, and more');
    await mount();
    expect(host.querySelector('.recovered')).not.toBeNull();
  });

  it('⚠️ says when the post was saved AFTER the copy', async () => {
    seedCopy('Old copy', 'x', Date.UTC(2026, 0, 1));
    await mount({ ...EXISTING, updatedAt: Date.UTC(2026, 5, 1) / 1000 });
    expect(host.querySelector('.recovered')?.textContent).toMatch(/saved after that/);

    // the control: a server copy older than the local one gets no warning
    unmount();
    seedCopy('Old copy', 'x', Date.UTC(2026, 5, 1));
    await mount({ ...EXISTING, updatedAt: Date.UTC(2026, 0, 1) / 1000 });
    expect(host.querySelector('.recovered')).not.toBeNull();
    expect(host.querySelector('.recovered')?.textContent).not.toMatch(/saved after that/);
  });

  /**
   * ⚠️ The server has no storage and renders no banner; the client's first render must
   * match it or hydration fails. So with a copy waiting, the SERVER render has no banner.
   */
  it('the server render never has the banner', async () => {
    seedCopy('The lost title', 'the lost paragraph');
    const { PostForm } = await import('../src/editor/PostForm');
    const html = renderToString(<PostForm existing={EXISTING} />);
    expect(html).toContain('A post'); // the control: it rendered the form
    expect(html).not.toContain('were found in this browser');
  });
});

describe('⭐ only a save the server accepted retires the copy', () => {
  it('a successful save removes it', async () => {
    await mount();
    type('Saved properly');
    await wait(WAIT);
    expect(stored()?.title).toBe('Saved properly');

    await click(/Save as draft/);
    expect(stored()).toBeNull();
    expect(host.querySelector('.localcopy')).toBeNull();
  });

  it('⛔ a REFUSED save keeps it', async () => {
    publishAction.mockResolvedValue({ ok: false, error: 'slug taken' });
    await mount();
    type('Refused');
    await wait(WAIT);
    await click(/Save as draft/);
    expect(host.textContent).toContain('Not saved.');
    expect(stored()?.title).toBe('Refused');
  });

  /**
   * ⛔ A rejection takes a different branch from a bad answer (2026-09-18:
   * every fixture returned a bad status; all three real failures were rejections).
   */
  it('⛔ a save that never answered keeps it', async () => {
    publishAction.mockRejectedValue(new Error('network gone'));
    await mount();
    type('Never answered');
    await wait(WAIT);
    let thrown: unknown;
    try {
      await act(async () => {
        button(/Save as draft/).click();
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
    } catch (error) {
      thrown = error;
    }
    expect(stored()?.title).toBe('Never answered');
    // ⚠️ Recorded rather than asserted: what React does with the rejection is not
    // this test's subject — the copy surviving it is.
    void thrown;
  });

  it('a new post keeps its copy under "new" until saved, then under nothing', async () => {
    publishAction.mockResolvedValue({ ok: true, id: 'n1', slug: 'x', status: 'draft', url: '/', purgeFailures: [] });
    await mount(null);
    expect(host.querySelector('.meta')?.textContent ?? '', 'the control: this really is a NEW post').not.toMatch(/Editing an existing post/);
    type('Brand new');
    await wait(WAIT);
    expect(JSON.parse(window.localStorage.getItem('theoria:unsaved:new')!).title).toBe('Brand new');

    await click(/Save as draft/);
    expect(window.localStorage.getItem('theoria:unsaved:new')).toBeNull();
    expect(window.localStorage.getItem('theoria:unsaved:n1')).toBeNull();

    // and once it has an id, further typing is kept under it
    type('Brand new, edited');
    await wait(WAIT);
    expect(JSON.parse(window.localStorage.getItem('theoria:unsaved:n1')!).title).toBe('Brand new, edited');
  });
});

describe('⛔ a browser that will not keep a copy says so', () => {
  const original = Object.getOwnPropertyDescriptor(window, 'localStorage')!;
  afterEach(() => {
    Object.defineProperty(window, 'localStorage', original);
  });

  it('the warning names the reason', async () => {
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
      removeItem: () => undefined,
    };
    Object.defineProperty(window, 'localStorage', { configurable: true, value: full });
    expect(() => window.localStorage.setItem('x', 'y'), 'the control: the stub must bite').toThrow();

    await mount();
    type('Nowhere to keep this');
    await wait(WAIT);
    const status = host.querySelector('.localcopy');
    expect(status?.getAttribute('role')).toBe('alert');
    expect(status?.textContent).toMatch(/not keeping a copy: the browser's storage for this site is full/);
  });
});

function browserWorks(): boolean {
  window.localStorage.setItem('probe', '1');
  const ok = window.localStorage.getItem('probe') === '1';
  window.localStorage.removeItem('probe');
  return ok;
}
