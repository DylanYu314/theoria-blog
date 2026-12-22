// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';

/** ⭐ #306. The bar over the post list: what it sends, and what it says it will do first. */

const bulkEditAction = vi.fn();
const refresh = vi.fn();
vi.mock('@/app/(admin)/admin/(signed-in)/posts/bulk-actions', () => ({ bulkEditAction: (input: unknown) => bulkEditAction(input) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
const { BulkEdit } = await import('../src/admin/BulkEdit');

let root: Root;
let host: HTMLElement;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  bulkEditAction.mockReset().mockResolvedValue({ ok: true, changed: 2, unchanged: 0, purgeFailures: [] });
  refresh.mockReset();
  host = document.body.appendChild(document.createElement('div'));
  await act(async () => {
    root = createRoot(host);
    root.render(
      <BulkEdit categories={[{ slug: 'life', name: 'Life' }]} tags={[{ slug: 'maths', name: 'Maths' }]} folders={[{ id: 'F1', name: 'Start here' }]}>
        <ul>
          {['a', 'b', 'c'].map((id) => (
            <li key={id}>
              <input type="checkbox" name="post" value={id} />
            </li>
          ))}
        </ul>
      </BulkEdit>,
    );
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const box = (id: string) => host.querySelector<HTMLInputElement>(`input[value="${id}"]`)!;
const button = (name: RegExp) => [...host.querySelectorAll('button')].find((b) => name.test(b.textContent ?? ''));
const press = (name: RegExp) => act(async () => button(name)!.click());
const choose = (label: string, value: string) =>
  act(async () => {
    const select = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
const tick = (...ids: string[]) => act(async () => ids.forEach((id) => box(id).click()));

describe('the bulk bar', () => {
  it('offers nothing to change until something is ticked', async () => {
    expect(button(/^Change|^Clear the/)).toBeUndefined();
    await tick('a');
    expect(host.textContent).toContain('1 post ticked');
  });

  it('⛔ ticking alone never arms a change: the button waits for a value', async () => {
    await tick('a');
    expect(button(/^Change 1 post$/)!.disabled).toBe(true);
  });

  it('⛔ sends the ticked posts in list order, and not the others', async () => {
    await tick('c', 'a');
    await press(/^Maths$/);
    await press(/^Change 2 posts$/);
    expect(bulkEditAction).toHaveBeenCalledExactlyOnceWith({ ids: ['a', 'c'], operation: 'add-tags', value: 'Maths' });
    expect(host.textContent).toContain('2 posts changed.');
    expect(refresh).toHaveBeenCalledOnce();
    // ⛔ And lets go of them, so a second click cannot do it again.
    expect([box('a').checked, box('c').checked]).toEqual([false, false]);
  });

  it('⛔ clearing a category says that is what it will do', async () => {
    await tick('a');
    await choose('What to change', 'category');
    await press(/^Clear the category of 1 post$/);
    expect(bulkEditAction).toHaveBeenCalledExactlyOnceWith({ ids: ['a'], operation: 'category', value: '' });
  });

  it('ticks all shown, and adds them to a folder by its id', async () => {
    await press(/Tick all shown/);
    await choose('What to change', 'add-to-folder');
    await choose('Folder to add to', 'F1');
    await press(/^Change 3 posts$/);
    expect(bulkEditAction).toHaveBeenCalledExactlyOnceWith({ ids: ['a', 'b', 'c'], operation: 'add-to-folder', value: 'F1' });
  });

  it.each([
    ['a refusal', () => Promise.resolve({ ok: false, error: 'nothing was changed: too many tags' }), 'too many tags'],
    ['no answer at all', () => Promise.reject(new Error('gone')), 'the server did not answer'],
  ])('%s is shown, and the ticks stay', async (_what, answer, text) => {
    bulkEditAction.mockImplementation(answer);
    await tick('a');
    await press(/^Maths$/);
    await press(/^Change 1 post$/);
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(text);
    expect(box('a').checked).toBe(true);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('⛔ a purge that failed is said out loud, though the change was made', async () => {
    bulkEditAction.mockResolvedValue({ ok: true, changed: 1, unchanged: 0, purgeFailures: ['HTTP 403'] });
    await tick('a');
    await press(/^Maths$/);
    await press(/^Change 1 post$/);
    expect(host.textContent).toContain('The edge was not told');
    expect(host.textContent).toContain('HTTP 403');
  });
});
