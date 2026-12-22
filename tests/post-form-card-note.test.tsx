// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';

/**
 * ⭐ #118. A published post with no social card says why, where I just pressed
 * Publish — a card note that only lived in the action's return value would be the
 * silent kind of failure this project keeps finding.
 */

const outcome = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

vi.mock('@/app/(admin)/admin/(signed-in)/posts/actions', () => ({
  publishAction: async () => outcome.value,
}));

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
});

async function publishWith(result: Record<string, unknown>): Promise<HTMLElement> {
  outcome.value = result;
  const { PostForm } = await import('../src/editor/PostForm');
  const host = document.createElement('div');
  document.body.appendChild(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => {
    root = createRoot(host);
    root.render(
      <PostForm
        existing={{
          id: 'p1',
          slug: 'a-post',
          title: 'A post',
          summary: null,
          status: 'published',
          pinned: false,
          tags: [],
          category: '',
          doc: { type: 'doc', content: [{ type: 'paragraph' }] },
        }}
      />,
    );
  });
  const button = [...host.querySelectorAll('button')].find((b) => /Update|Publish/.test(b.textContent ?? ''))!;
  await act(async () => button.click());
  return host;
}

const OK = { ok: true, id: 'p1', slug: 'a-post', status: 'published', url: '/posts/a-post', purgeFailures: [] };

describe('the card note', () => {
  it('is shown, with the reason, when the post has no card', async () => {
    const host = await publishWith({ ...OK, cardNote: 'the card font has no “𠀀”' });
    expect(host.querySelector('.msg.ok')?.textContent).toContain('Published.');
    expect(host.querySelector('.cardnote')?.textContent).toBe('No social card: the card font has no “𠀀”.');
  });

  /** ⛔ The other direction: a post that HAS its card is not told it lacks one. */
  it('is absent when there is nothing to say', async () => {
    const host = await publishWith(OK);
    expect(host.querySelector('.msg.ok')).not.toBeNull();
    expect(host.querySelector('.cardnote')).toBeNull();
  });
});
