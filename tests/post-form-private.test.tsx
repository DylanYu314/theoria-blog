// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';

/** ⛔ #409. What the buttons SEND: a private post must never be published by habit. */

const sent = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[] }));
vi.mock('@/app/(admin)/admin/(signed-in)/posts/actions', () => ({
  publishAction: async (input: Record<string, unknown>) => {
    sent.calls.push(input);
    return { ok: true, id: 'p1', slug: 'a', status: input.status, url: '/posts/a', purgeFailures: [] };
  },
}));

let root: Root | undefined;
let host: HTMLElement;
beforeEach(() => {
  sent.calls = [];
});
afterEach(() => {
  act(() => root?.unmount());
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const TEN_YEARS = Math.floor(new Date(2036, 11, 22, 9, 30).getTime() / 1000);

async function open(status: 'draft' | 'published' | 'private', scheduledFor: number | null = null) {
  const { PostForm } = await import('../src/editor/PostForm');
  host = document.createElement('div');
  document.body.appendChild(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => {
    root = createRoot(host);
    root.render(
      <PostForm
        existing={{
          id: 'p1', slug: 'a', title: 'A year', summary: null, status, pinned: false, tags: [], category: '', scheduledFor,
          doc: { type: 'doc', content: [{ type: 'paragraph' }] },
        }}
      />,
    );
  });
}
const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const press = (label: string) => act(async () => button(label)!.click());
async function type(value: string) {
  const input = host.querySelector<HTMLInputElement>('#opens-at')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('⛔ a private post', () => {
  it('the first button keeps it private, with its date', async () => {
    await open('private', TEN_YEARS);
    expect(host.querySelector('.actions button')?.textContent?.trim()).toBe('Save, still private');
    await press('Save, still private');
    expect(sent.calls).toMatchObject([{ status: 'private', scheduledFor: TEN_YEARS }]);
  });

  it('there is no plain Publish, Update or Schedule on it', async () => {
    await open('private');
    for (const label of ['Publish', 'Update', 'Schedule…']) expect(button(label), label).toBeUndefined();
    expect(button('Make public…')).toBeDefined(); // the control: the buttons are there to be found
  });

  it('making it public asks, and No sends nothing', async () => {
    const ask = vi.fn(() => false);
    vi.stubGlobal('confirm', ask);
    await open('private');
    await press('Make public…');
    expect(ask).toHaveBeenCalledWith('Make this private post public? Everyone can read it from now on.');
    expect(sent.calls).toEqual([]);
    ask.mockReturnValue(true);
    await press('Make public…');
    expect(sent.calls).toMatchObject([{ status: 'published' }]);
  });

  it('clearing the date sends null, which is never', async () => {
    await open('private', TEN_YEARS);
    await type('');
    await press('Save, still private');
    expect(sent.calls[0]).toHaveProperty('scheduledFor', null);
  });
});

describe('keeping a post private', () => {
  it('is a button and a date, and afterwards the form is a private one', async () => {
    await open('draft');
    expect(host.querySelector('#opens-at')).toBeNull();
    await press('Keep private…');
    await type('2036-12-22T09:30');
    await press('Keep it private');
    expect(sent.calls).toMatchObject([{ status: 'private', scheduledFor: TEN_YEARS }]);
    expect(host.querySelector('.msg.ok')?.textContent).toContain('Only I can read it until');
    expect(button('Save, still private')).toBeDefined();
    expect(button('Publish')).toBeUndefined();
  });

  it('a public one is warned that it may have been read already; a draft is not', async () => {
    await open('published');
    await press('Keep private…');
    expect(host.querySelector('.keepprivate')?.textContent).toContain('may already have read');
    act(() => root?.unmount());
    host.remove();
    await open('draft');
    await press('Keep private…');
    expect(host.querySelector('.keepprivate')?.textContent).not.toContain('may already have read');
  });
});
