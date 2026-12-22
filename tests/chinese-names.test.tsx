// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { NamedThing } from '../src/db/queries/names';

/** ⭐ #369. The names' form. What they do to the pages is in chinese-pages.test.tsx. */

const save = vi.fn();
vi.mock('@/app/(admin)/admin/(signed-in)/posts/review-actions', () => ({ saveNamesAction: (...args: unknown[]) => save(...args) }));
const { ChineseNames } = await import('../src/admin/ChineseNames');

const NAMES: NamedThing[] = [
  { kind: 'category', id: 'c', english: 'Life', englishDescription: '', name: '生活', description: '' },
  { kind: 'tag', id: 't', english: 'Maths', englishDescription: '', name: '', description: '' },
  { kind: 'folder', id: 'f', english: 'Start', englishDescription: 'Read these first', name: '', description: '' },
];
let root: Root;
let host: HTMLElement;
const text = () => host.textContent ?? '';
const input = (id: string) => host.querySelector<HTMLInputElement>(`#${id}`)!;
const type = (id: string, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(id), value);
    input(id).dispatchEvent(new Event('input', { bubbles: true }));
  });
const button = () => host.querySelector('button')!;
const press = () => act(async () => button().click());
const leaving = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
const mount = (names = NAMES) => act(async () => root.render(<ChineseNames names={names} />));

beforeEach(() => {
  save.mockReset().mockResolvedValue({ ok: true, purgeFailures: [] });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it('shows what is named, counts what is not, and is absent when there is nothing to name', async () => {
  await mount();
  expect(input('zh-name-0').value).toBe('生活');
  expect(text()).toContain('2 not named yet');
  expect(text()).toContain('Read these first');
  await mount([]);
  expect(text()).toBe('');
});

it('⛔ sends only what I changed, so another tab’s name is not undone', async () => {
  await mount();
  expect(button().disabled).toBe(true);
  await type('zh-name-1', '数学');
  await press();
  expect(save.mock.calls).toEqual([[[{ kind: 'tag', id: 't', name: '数学', description: '' }]]]);
  expect(text()).toContain('Names saved.');
  expect(text()).toContain('1 not named yet');
  expect(button().disabled).toBe(true);
});

it('⛔ asks before the tab closes over an unsaved name, and only then', async () => {
  await mount();
  expect(leaving()).toBe(false);
  await type('zh-name-1', '数学');
  expect(leaving()).toBe(true);
  await press();
  expect(leaving()).toBe(false);
});

it('⛔ what is typed while a save is on its way is still unsaved after it', async () => {
  let finish!: (value: unknown) => void;
  save.mockReturnValue(new Promise((done) => (finish = done)));
  await mount();
  await type('zh-name-1', '数');
  await press();
  await type('zh-name-1', '数学');
  await act(async () => finish({ ok: true, purgeFailures: [] }));
  expect(text()).toContain('unsaved');
  expect(button().disabled).toBe(false);
});

describe('when it does not work', () => {
  it.each([
    ['refused', () => save.mockResolvedValue({ ok: false, error: 'one tag no longer exists' }), 'one tag no longer exists'],
    ['never answered', () => save.mockRejectedValue(new TypeError('fetch failed')), 'may have been saved'],
  ])('⛔ %s: says so and keeps what I typed', async (_, arrange, words) => {
    arrange();
    await mount();
    await type('zh-name-1', '数学');
    await press();
    expect(text()).toContain(words);
    expect(input('zh-name-1').value).toBe('数学');
    expect(button().disabled).toBe(false);
  });

  it('says when the edge was not purged', async () => {
    save.mockResolvedValue({ ok: true, purgeFailures: ['purge returned 500'] });
    await mount();
    await type('zh-name-1', '数学');
    await press();
    expect(text()).toContain('purge returned 500');
  });
});
