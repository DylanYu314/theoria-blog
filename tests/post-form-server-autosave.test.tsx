// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type { ExistingPost } from '../src/editor/PostForm';
import type { PendingAutosave } from '../src/db/queries/revisions';

/**
 * ⭐ #302 part 2, through the real form: after ten quiet seconds the editor autosaves
 * to the server, the status says so only once the server has answered, and a post
 * reopened on another device offers the autosave back.
 *
 * ⚠️ Only setTimeout/clearTimeout are faked, and the first test asserts the fake is
 * what the form's timer used: nothing is sent at 9.9 s, something is at 10 s.
 */

const publishAction = vi.fn();
const autosaveAction = vi.fn();
const discardAutosavesAction = vi.fn();
vi.mock('@/app/(admin)/admin/(signed-in)/posts/actions', () => ({
  publishAction: (...a: unknown[]) => publishAction(...a),
  autosaveAction: (...a: unknown[]) => autosaveAction(...a),
  discardAutosavesAction: (...a: unknown[]) => discardAutosavesAction(...a),
}));

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const EXISTING: ExistingPost = {
  id: 'p1',
  slug: 'a-post',
  title: 'A post',
  summary: 'One line',
  status: 'published',
  pinned: false,
  tags: ['Maths'],
  category: '',
  doc: doc('saved words'),
  updatedAt: Date.UTC(2026, 9, 20, 9) / 1000,
};

let root: Root | undefined;
let host: HTMLElement;
beforeEach(() => {
  window.localStorage.clear();
  for (const mock of [publishAction, autosaveAction, discardAutosavesAction]) mock.mockReset();
  publishAction.mockResolvedValue({ ok: true, id: 'p1', slug: 'a-post', status: 'published', url: '/', purgeFailures: [] });
  autosaveAction.mockImplementation(async () => ({ ok: true, written: true, at: Math.floor(Date.now() / 1000) }));
  discardAutosavesAction.mockResolvedValue({ ok: true });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
  window.localStorage.clear();
});

async function mount(existing: ExistingPost | null = EXISTING, serverDraft?: PendingAutosave, revision?: PendingAutosave): Promise<void> {
  const { PostForm } = await import('../src/editor/PostForm');
  host = document.createElement('div');
  host.className = 'admin';
  document.body.appendChild(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => {
    root = createRoot(host);
    root.render(<PostForm existing={existing ?? undefined} serverDraft={serverDraft} revision={revision} />);
  });
}

function type(value: string, field = '#title'): void {
  const input = host.querySelector<HTMLInputElement>(field)!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
  // let a resolved action's .then run
  await act(async () => {
    await Promise.resolve();
  });
}

const status = () => [...host.querySelectorAll('.localcopy')].map((p) => p.textContent).join(' | ');
const click = async (label: RegExp) => {
  const button = [...host.querySelectorAll('button')].find((b) => label.test(b.textContent ?? ''));
  expect(button, `no button ${label}`).toBeDefined();
  await act(async () => button!.click());
};

describe('⭐ ten quiet seconds, then the server', () => {
  it('nothing at 9.9 s, the title, summary and body at 10 s — and the status only after the answer', async () => {
    await mount();
    type('A better title');
    await advance(9_900);
    expect(autosaveAction, 'sent before the pause - or the fake timer is not the one in use').not.toHaveBeenCalled();
    await advance(100);
    expect(autosaveAction).toHaveBeenCalledTimes(1);
    // ⛔ docJson is a STRING: an object crossing the server-action boundary lost its attrs.
    expect(autosaveAction.mock.calls[0]![0]).toEqual({
      id: 'p1',
      title: 'A better title',
      summary: 'One line',
      docJson: JSON.stringify(doc('saved words')),
    });
    expect(status()).toMatch(/autosaved to the server/);
    // ⛔ An existing post is never SAVED by the autosave — a published one would change live.
    expect(publishAction).not.toHaveBeenCalled();
  });

  it('⛔ never optimistic: while the server has not answered, it does not say autosaved', async () => {
    autosaveAction.mockImplementation(() => new Promise(() => undefined));
    await mount();
    type('Still waiting');
    await advance(10_000);
    expect(autosaveAction).toHaveBeenCalledTimes(1); // the control: it WAS sent
    expect(status()).not.toMatch(/autosaved/);
  });

  it('typing again restarts the pause; the same text is not sent twice', async () => {
    await mount();
    type('One');
    await advance(6_000);
    type('Two');
    await advance(6_000);
    expect(autosaveAction).not.toHaveBeenCalled();
    await advance(4_000);
    expect(autosaveAction).toHaveBeenCalledTimes(1);
    await advance(30_000);
    expect(autosaveAction).toHaveBeenCalledTimes(1);
  });

  /** ⛔ Both kinds of failure, which take different branches (2026-09-18). */
  it.each([
    ['a refusal', () => autosaveAction.mockResolvedValue({ ok: false, error: 'document nests deeper than 20' }), /Not autosaved to the server: document nests deeper than 20/],
    ['a rejection', () => autosaveAction.mockRejectedValue(new Error('offline')), /Not autosaved to the server: the server did not answer/],
  ])('%s says so, as an alert', async (_label, arrange, message) => {
    arrange();
    await mount();
    type('Will fail');
    await advance(10_000);
    const alert = host.querySelector('.autosave-error');
    expect(alert?.getAttribute('role')).toBe('alert');
    expect(alert?.textContent).toMatch(message);
  });

  it('a save clears the server status with the rest', async () => {
    await mount();
    type('Then saved');
    await advance(10_000);
    expect(status()).toMatch(/autosaved/);
    await click(/Update/);
    await advance(0);
    expect(host.querySelector('.localcopy')).toBeNull();
  });
});

/**
 * ⭐ #332. A NEW post saves itself as a draft — it was only ever in one browser's
 * /admin/posts/new, so closing the tab read as lost: it was in no list.
 */
describe('⭐ a new post saves itself as a draft', () => {
  const created = { ok: true, id: 'n1', slug: 'brand-new', status: 'draft', url: '/admin/posts/n1/edit', purgeFailures: [] };
  beforeEach(() => {
    window.history.replaceState(null, '', '/admin/posts/new');
    publishAction.mockResolvedValue(created);
  });

  it('nothing at 9.9 s; at 10 s a DRAFT is created, and it says so with a link to it', async () => {
    await mount(null);
    type('Brand new');
    await advance(9_900);
    expect(publishAction).not.toHaveBeenCalled();
    expect(window.localStorage.getItem('theoria:unsaved:new')).not.toBeNull(); // kept meanwhile
    await advance(100);
    expect(publishAction).toHaveBeenCalledTimes(1);
    expect(publishAction.mock.calls[0]![0]).toMatchObject({ id: undefined, title: 'Brand new', slug: 'brand-new', status: 'draft' });
    expect(host.querySelector('.autodraft')?.textContent).toMatch(/Saved as a draft on its own .* it is in Posts now/);
    expect(host.querySelector('.autodraft a')?.getAttribute('href')).toBe('/admin/posts/n1/edit');
    // ⛔ The address does NOT move: replaceState raced the save's refresh and swapped the form.
    expect(window.location.pathname).toBe('/admin/posts/new');
    expect(window.localStorage.getItem('theoria:unsaved:new')).toBeNull();
  });

  it('⭐ and from then on it is an existing post: the next pause autosaves, never re-creates', async () => {
    await mount(null);
    type('Brand new');
    await advance(10_000);
    type('Brand new, retitled');
    await advance(10_000);
    expect(publishAction).toHaveBeenCalledTimes(1);
    expect(autosaveAction).toHaveBeenCalledTimes(1);
    expect(autosaveAction.mock.calls[0]![0]).toMatchObject({ id: 'n1', title: 'Brand new, retitled' });
  });

  it('⛔ no title, no draft — and the status says why, while the browser keeps a copy', async () => {
    await mount(null);
    type('only a summary', '#summary');
    await advance(30_000);
    expect(publishAction).not.toHaveBeenCalled();
    expect(host.querySelector('.autodraft')?.textContent).toMatch(/Give it a title/);
    expect(window.localStorage.getItem('theoria:unsaved:new')).not.toBeNull(); // the control: it IS unsaved work
  });

  it('⛔ Publish clicked while the first save is in flight updates THAT post, not a second one', async () => {
    let answer: (value: unknown) => void = () => undefined;
    publishAction.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    publishAction.mockResolvedValueOnce({ ...created, status: 'published', url: '/posts/brand-new' });
    await mount(null);
    type('Brand new');
    await advance(10_000);
    expect(publishAction).toHaveBeenCalledTimes(1);
    await click(/^Publish$/);
    expect(publishAction, 'Publish went out before the first save answered').toHaveBeenCalledTimes(1);
    await act(async () => answer(created));
    await advance(0);
    expect(publishAction).toHaveBeenCalledTimes(2);
    expect(publishAction.mock.calls[1]![0]).toMatchObject({ id: 'n1', status: 'published' });
  });

  it.each([
    ['a refusal', () => publishAction.mockResolvedValueOnce({ ok: false, error: 'brand-new is taken — choose another', reason: 'slug-taken' }), /Not saved as a draft yet: brand-new is taken/],
    ['a rejection', () => publishAction.mockRejectedValueOnce(new Error('offline')), /Not saved as a draft yet: the server did not answer/],
  ])('⛔ %s says so — and the next change tries again', async (_label, arrange, message) => {
    arrange();
    await mount(null);
    type('Brand new');
    await advance(10_000);
    const alert = host.querySelector('.autodraft');
    expect(alert?.getAttribute('role')).toBe('alert');
    expect(alert?.textContent).toMatch(message);
    expect(window.location.pathname).toBe('/admin/posts/new');
    type('Brand new two');
    await advance(10_000);
    expect(publishAction).toHaveBeenCalledTimes(2);
    expect(host.querySelector('.autodraft')?.textContent).toMatch(/Saved as a draft on its own/);
  });
});

describe('⭐ and offered back on another device', () => {
  const serverDraft = (minutesAfterSave: number, text = 'autosaved words'): PendingAutosave => ({
    at: EXISTING.updatedAt! + minutesAfterSave * 60,
    title: 'Autosaved title',
    summary: 'Autosaved line',
    doc: doc(text),
  });

  it('the banner says the server, and Restore brings the title, summary and body — keeping the tags', async () => {
    await mount(EXISTING, serverDraft(5));
    expect(host.querySelector('.recovered')?.textContent).toMatch(/were found on the server, autosaved/);
    await click(/Restore them/);
    expect(host.querySelector<HTMLInputElement>('#title')!.value).toBe('Autosaved title');
    expect(host.querySelector<HTMLInputElement>('#summary')!.value).toBe('Autosaved line');
    expect(host.querySelector('.ProseMirror')?.textContent).toContain('autosaved words');
    expect(host.querySelector<HTMLInputElement>('#tags')!.value).toBe('Maths');
  });

  it('Discard clears the server autosaves and the browser copy', async () => {
    window.localStorage.setItem('theoria:unsaved:p1', 'stale but present');
    await mount(EXISTING, serverDraft(5));
    await click(/Discard/);
    expect(discardAutosavesAction).toHaveBeenCalledWith('p1');
    expect(window.localStorage.getItem('theoria:unsaved:p1')).toBeNull();
  });

  it('when this browser has a NEWER copy, that one is offered', async () => {
    const local = {
      v: 1,
      savedAt: (EXISTING.updatedAt! + 600) * 1000,
      title: 'Browser title',
      slug: 'a-post',
      slugTouched: true,
      summary: 'One line',
      pinned: false,
      tagText: 'Maths',
      category: '',
      doc: doc('browser words'),
    };
    window.localStorage.setItem('theoria:unsaved:p1', JSON.stringify(local));
    await mount(EXISTING, serverDraft(5));
    expect(host.querySelector('.recovered')?.textContent).toMatch(/in this browser/);
    expect(host.querySelector('.recovered')?.textContent).toContain('Browser title');
  });

  it('an autosave identical to what loaded is not offered', async () => {
    await mount(EXISTING, { at: EXISTING.updatedAt! + 60, title: 'A post', summary: 'One line', doc: doc('saved words') });
    expect(host.querySelector('.recovered')).toBeNull();
  });

  it('⛔ while the banner waits, nothing is autosaved over it', async () => {
    await mount(EXISTING, serverDraft(5));
    type('Typed before choosing');
    await advance(20_000);
    expect(autosaveAction).not.toHaveBeenCalled();
    await click(/Discard/);
    type('Typed after choosing');
    await advance(10_000);
    expect(autosaveAction).toHaveBeenCalledTimes(1); // the control
  });
});

/** ⭐ #317. A revision chosen on the history page, offered by the same banner. */
describe('⭐ restoring a revision', () => {
  const revision: PendingAutosave = { at: Date.UTC(2026, 8, 1) / 1000, title: 'An old title', summary: 'An old line', doc: doc('old words') };

  it('is offered FIRST — even over a newer autosave — and Restore puts it in the editor', async () => {
    await mount(EXISTING, { at: EXISTING.updatedAt! + 300, title: 'Autosaved', summary: '', doc: doc('autosaved') }, revision);
    expect(host.querySelector('.recovered')?.textContent).toMatch(/revision from .* is ready to restore/);
    await click(/Restore them/);
    expect(host.querySelector<HTMLInputElement>('#title')!.value).toBe('An old title');
    expect(host.querySelector('.ProseMirror')?.textContent).toContain('old words');
  });

  it('⛔ declining it deletes NOTHING — not the autosaves, not the browser copy', async () => {
    // ⚠️ A server autosave IS present: without one, "not deleted" could not fail.
    await mount(EXISTING, { at: EXISTING.updatedAt! + 300, title: 'Autosaved', summary: '', doc: doc('autosaved') }, revision);
    await click(/Discard/);
    expect(discardAutosavesAction).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLInputElement>('#title')!.value).toBe('A post'); // and nothing was applied
  });

  /**
   * ⛔ Found by the test above in its first form: with a browser copy waiting, declining
   * the revision let the local-copy effect clear that copy — unsaved work I was never
   * shown. Now it is announced on the revision's banner and offered next.
   */
  it('⛔ unsaved work waiting behind the revision is announced, and offered next', async () => {
    const local = {
      v: 1, savedAt: (EXISTING.updatedAt! + 600) * 1000, title: 'Browser title', slug: 'a-post', slugTouched: true,
      summary: 'One line', pinned: false, tagText: 'Maths', category: '', doc: doc('browser words'),
    };
    window.localStorage.setItem('theoria:unsaved:p1', JSON.stringify(local));
    await mount(EXISTING, undefined, revision);
    expect(host.querySelector('.recovered')?.textContent).toMatch(/also unsaved changes .* offered next/);
    await click(/Discard/);
    expect(host.querySelector('.recovered')?.textContent).toMatch(/were found in this browser/);
    expect(window.localStorage.getItem('theoria:unsaved:p1')).not.toBeNull();
  });
});
