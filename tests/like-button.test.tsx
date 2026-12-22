// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { LikeButton } from '../src/app/(public)/LikeButton';
import { LIKE_EPOCH_SECONDS } from '../src/analytics/likes';

/**
 * ⭐ #290. The button: the count comes from a fetch, never from the cached page, and a
 * like is shown only once the server has accepted it.
 *
 * ⚠️ `fetch` is replaced by a stub that answers per call, and the first test checks the
 * stub is what the component actually used — a stub not in the call path measures nothing.
 */

type Answer = { status: number; body?: unknown } | Error;
let answers: Answer[] = [];
const calls: Array<{ url: string; method: string }> = [];

beforeEach(() => {
  answers = [];
  calls.length = 0;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET' });
    const next = answers.shift();
    if (!next) return new Promise(() => undefined); // never answers
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(
      new Response(next.body === undefined ? null : JSON.stringify(next.body), { status: next.status }),
    );
  });
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

async function mount(): Promise<HTMLElement> {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.appendChild(host);
  await act(async () => {
    root = createRoot(host);
    root.render(<LikeButton slug="a-post" />);
  });
  await settle();
  return host;
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const button = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('.like button');
const countOf = (host: HTMLElement) => host.querySelector('.like-count')?.textContent;

describe('⛔ the count is never in the page', () => {
  it('the server html has no button and no number', () => {
    const html = renderToString(<LikeButton slug="a-post" />);
    expect(html).toBe('');
  });
});

describe('the count arrives by fetch', () => {
  it('reads /api/like for this post, and shows what it says', async () => {
    answers.push({ status: 200, body: { count: 3, liked: false } });
    const host = await mount();
    expect(calls[0]).toEqual({ url: '/api/like?slug=a-post', method: 'GET' }); // the stub is in the path
    expect(button(host)?.textContent).toBe('♡ Like');
    expect(button(host)?.getAttribute('aria-pressed')).toBe('false');
    expect(countOf(host)).toBe('3');
  });

  it('a post with nothing to show — a 404 — renders nothing', async () => {
    answers.push({ status: 404, body: { error: 'not found' } });
    const host = await mount();
    expect(host.innerHTML).toBe('');
    expect(calls).toHaveLength(1); // the control: it did ask
  });

  it('a reader who already liked it sees it pressed', async () => {
    answers.push({ status: 200, body: { count: 5, liked: true } });
    const host = await mount();
    expect(button(host)?.textContent).toBe('♥ Liked');
    expect(button(host)?.disabled).toBe(true);
  });
});

describe('liking', () => {
  it('⛔ nothing changes until the server answers, then the answer is shown', async () => {
    answers.push({ status: 200, body: { count: 3, liked: false } });
    const host = await mount();

    // the POST is left hanging: no optimistic count
    await act(async () => {
      button(host)!.click();
    });
    expect(calls[1]).toEqual({ url: '/api/like', method: 'POST' });
    expect(countOf(host)).toBe('3');
    expect(button(host)?.textContent).toBe('♡ Like');
    expect(button(host)?.disabled).toBe(true); // but not clickable twice
  });

  it('an accepted like shows the server’s count, pressed', async () => {
    answers.push({ status: 200, body: { count: 3, liked: false } }, { status: 200, body: { count: 4, liked: true } });
    const host = await mount();
    await act(async () => {
      button(host)!.click();
    });
    await settle();
    expect(countOf(host)).toBe('4');
    expect(button(host)?.textContent).toBe('♥ Liked');
    expect(host.querySelector('.like-error')).toBeNull();
  });

  /**
   * ⛔ Both kinds of failure: a refusal is a bad STATUS, a dropped connection is a
   * REJECTION, and they take different branches (2026-09-18).
   */
  it.each([
    ['a refusal (429)', { status: 429, body: { error: 'too many requests' } } as Answer],
    ['a rejection', new Error('network gone') as Answer],
  ])('%s says so, and the count does not move', async (_label, failure) => {
    answers.push({ status: 200, body: { count: 3, liked: false } }, failure);
    const host = await mount();
    await act(async () => {
      button(host)!.click();
    });
    await settle();
    expect(host.querySelector('.like-error')?.textContent).toMatch(/did not go through/);
    expect(countOf(host)).toBe('3');
    expect(button(host)?.disabled).toBe(false); // it can be tried again
  });
});

describe('⛔ /privacy says what a like keeps, in the same PR', () => {
  it('names the thirty-day key and its deletion — and the epoch really is thirty days', async () => {
    const { default: PrivacyPage } = await import('../src/app/(public)/privacy/page');
    const text = renderToString(<PrivacyPage />).replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'");
    expect(LIKE_EPOCH_SECONDS / 86_400).toBe(30);
    expect(text).toMatch(/the key lasts thirty days/);
    expect(text).toMatch(/Each key is deleted when its thirty days are over/);
    // and the view sentence no longer claims that NO count is ever shown
    expect(text).toMatch(/no view count is ever shown/);
    expect(text).not.toMatch(/no count is ever shown/);
  });
});
