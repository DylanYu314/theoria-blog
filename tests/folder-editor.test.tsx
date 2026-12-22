// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type { FolderForEdit } from '../src/db/queries/folders';

/**
 * ⭐ #218. The folder editor — the way in. ⛔ What it SENDS is asserted, not what it
 * shows: an order that looked right on screen and saved the old one would pass any
 * test that only read the DOM.
 */

const saveFolderAction = vi.fn<(input: { id: string; name: string; description: string; postIds: string[] }) => Promise<unknown>>(
  async () => ({ ok: true, purgeFailures: [] }),
);
const deleteFolderAction = vi.fn<(id: string) => Promise<unknown>>(async () => ({ ok: true }));
const push = vi.fn();

vi.mock('@/app/(admin)/admin/(signed-in)/folders/actions', () => ({
  saveFolderAction: (input: { id: string; name: string; description: string; postIds: string[] }) => saveFolderAction(input),
  deleteFolderAction: (id: string) => deleteFolderAction(id),
  createFolderAction: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  saveFolderAction.mockClear();
  deleteFolderAction.mockClear();
  push.mockClear();
});

const A = { id: 'pa', slug: 'a', title: 'Alpha', status: 'published' as const };
const B = { id: 'pb', slug: 'b', title: 'Bravo', status: 'draft' as const };
const C = { id: 'pc', slug: 'c', title: 'Charlie', status: 'published' as const };

const FOLDER: FolderForEdit = { id: 'f1', slug: 'start-here', name: 'Start here', description: '', posts: [A, B] };

async function mount() {
  const { FolderEditor } = await import('../src/admin/FolderEditor');
  const host = document.createElement('div');
  document.body.appendChild(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => {
    root = createRoot(host);
    root.render(<FolderEditor folder={FOLDER} allPosts={[A, B, C]} />);
  });
  return host;
}

const button = (host: HTMLElement, label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.getAttribute('aria-label') === label || b.textContent === label,
  )!;

async function save(host: HTMLElement): Promise<string[]> {
  await act(async () => button(host, 'Save').click());
  expect(saveFolderAction).toHaveBeenCalledTimes(1);
  return saveFolderAction.mock.calls[0]![0].postIds;
}

const shown = (host: HTMLElement) =>
  [...host.querySelectorAll('ol.foldermembers li .title')].map((li) => li.firstChild?.textContent?.trim());

describe('the order on screen is the order saved', () => {
  it('unchanged, it sends the order it opened with', async () => {
    expect(await save(await mount())).toEqual(['pa', 'pb']);
  });

  /** ⛔ The first version drew no numbers at all — a clipped list marker. Read the text. */
  it('numbers each post with its position, as text', async () => {
    const host = await mount();
    expect([...host.querySelectorAll('ol.foldermembers .pos')].map((n) => n.textContent)).toEqual(['1', '2']);
  });

  it('moving one down sends the new order — and shows it', async () => {
    const host = await mount();
    act(() => button(host, 'Move Alpha down').click());
    expect(shown(host)).toEqual(['Bravo', 'Alpha']);
    expect(await save(host)).toEqual(['pb', 'pa']);
  });

  it('the first cannot move up and the last cannot move down', async () => {
    const host = await mount();
    expect(button(host, 'Move Alpha up').disabled).toBe(true);
    expect(button(host, 'Move Bravo down').disabled).toBe(true);
    // the control: the moves that make sense are enabled
    expect(button(host, 'Move Alpha down').disabled).toBe(false);
  });

  it('removing one leaves it out of what is sent', async () => {
    const host = await mount();
    act(() => button(host, 'Remove Alpha from this folder').click());
    expect(await save(host)).toEqual(['pb']);
  });

  it('adding one puts it at the END, and it is no longer offered', async () => {
    const host = await mount();
    const select = host.querySelector<HTMLSelectElement>('#folder-add')!;
    expect([...select.options].map((o) => o.value)).toEqual(['', 'pc']);
    act(() => {
      select.value = 'pc';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    act(() => button(host, 'Add to the end').click());
    expect([...select.options].map((o) => o.value)).toEqual(['']);
    expect(await save(host)).toEqual(['pa', 'pb', 'pc']);
  });
});

describe('what it tells me', () => {
  it('a draft carries its status, so I know readers will not see it', async () => {
    const host = await mount();
    expect([...host.querySelectorAll('ol.foldermembers .badge')].map((b) => b.textContent)).toEqual(['published', 'draft']);
    expect(host.textContent).toContain('1 of 2 visible to readers');
  });
});

describe('deleting a folder', () => {
  /** ⛔ One click is not enough for the one action here that cannot be undone. */
  it('asks first, and only the second click deletes', async () => {
    const host = await mount();
    act(() => button(host, 'Delete this folder').click());
    expect(deleteFolderAction).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alertdialog"]')?.textContent).toContain('The posts in it are not touched');

    await act(async () => button(host, 'Yes, delete the folder').click());
    expect(deleteFolderAction).toHaveBeenCalledWith('f1');
    expect(push).toHaveBeenCalledWith('/admin/folders');
  });
});
