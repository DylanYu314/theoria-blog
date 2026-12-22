// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { PHASE_PRODUCTION_SERVER } from 'next/constants';
import nextConfig from '../next.config';

/**
 * ⛔ #406. A post over 1 MB opened and never saved: Next refused the request before my
 * code ran, and the form had nothing to show for a request that came back as a rejection.
 */

const answer = vi.hoisted(() => ({ next: (): Promise<unknown> => Promise.reject(new Error('unset')) }));
vi.mock('@/app/(admin)/admin/(signed-in)/posts/actions', () => ({ publishAction: () => answer.next() }));

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
});

async function press(): Promise<HTMLElement> {
  const { PostForm } = await import('../src/editor/PostForm');
  const host = document.createElement('div');
  document.body.appendChild(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => {
    root = createRoot(host);
    root.render(
      <PostForm
        existing={{
          id: 'p1', slug: 'a-post', title: 'A long post', summary: null, status: 'published', pinned: false,
          tags: [], category: '', doc: { type: 'doc', content: [{ type: 'paragraph' }] },
        }}
      />,
    );
  });
  await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Update')!.click());
  return host;
}

describe('a save that never comes back', () => {
  it('⛔ says so, and the form is still there with what I wrote', async () => {
    answer.next = () => Promise.reject(new Error('An unexpected response was received from the server.'));
    const host = await press();
    expect(host.querySelector('.msg.err')?.textContent).toContain('The server did not answer');
    expect(host.querySelector<HTMLInputElement>('#title')?.value).toBe('A long post');
  });

  it('the control: a save that does come back shows no error', async () => {
    answer.next = async () => ({ ok: true, id: 'p1', slug: 'a-post', status: 'published', url: '/posts/a-post', purgeFailures: [] });
    const host = await press();
    expect(host.querySelector('.msg.err')).toBeNull();
    expect(host.querySelector('.msg.ok')?.textContent).toContain('Published.');
  });
});

describe('how much one save may carry', () => {
  it("⛔ is 5 MB: above my own 2 MB limit, so the refusal is the one with words", () => {
    // ⚠️ A literal. Compared with LIMITS.bytes instead, the two could move together.
    expect(nextConfig(PHASE_PRODUCTION_SERVER).experimental?.serverActions).toMatchObject({ bodySizeLimit: '5mb' });
  });
});
