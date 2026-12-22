// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  THEME_CHOICES,
  THEME_STORAGE_KEY,
  ThemeChoice,
  applyChoice,
} from '../src/app/(public)/ThemeChoice';

/**
 * ⭐ Issue #233, ADR-0003's amendment A4. The reader's light/dark choice.
 *
 * ⛔ THREE OPTIONS, and the third is the one that matters. "Follow my system" is the
 * default and for most readers the right answer, so a control that can leave it and never
 * return is a setting with no undo.
 *
 * ⛔ AND `system` MUST REMOVE THE ATTRIBUTE rather than set it to anything. post.css
 * guards its media query with `:root:not([data-theme="light"])`, so a `data-theme=""` left
 * behind still matches it — nearly right, and it hides the one case that matters: choosing
 * light on a dark machine.
 */

let root: Root | undefined;
let host: HTMLElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  try {
    window.localStorage.clear();
  } catch {
    /* nothing to clear */
  }
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-theme');
  vi.restoreAllMocks();
});

async function mount(): Promise<void> {
  await act(async () => {
    root = createRoot(host);
    root.render(<ThemeChoice />);
  });
}

const button = (label: string) => {
  const found = [...host.querySelectorAll('button')].find((b) => b.textContent === label);
  if (!found) throw new Error(`no ${label} button`);
  return found as HTMLButtonElement;
};

const themeAttribute = () => document.documentElement.getAttribute('data-theme');

async function click(label: string): Promise<void> {
  await act(async () => {
    button(label).click();
  });
}

describe('the control', () => {
  it('⛔ offers all three, including the way back to the system default', async () => {
    await mount();
    for (const option of THEME_CHOICES) expect(button(option.label)).toBeTruthy();
    expect(THEME_CHOICES.map((o) => o.value)).toContain('system');
  });

  it('is labelled, and marks which one is on', async () => {
    await mount();
    expect(host.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Theme');
    expect(button('Auto').getAttribute('aria-pressed')).toBe('true');
    expect(button('Dark').getAttribute('aria-pressed')).toBe('false');
  });
});

describe('⛔ choosing a theme puts it on the document', () => {
  it('dark sets the attribute', async () => {
    await mount();
    await click('Dark');
    expect(themeAttribute()).toBe('dark');
    expect(button('Dark').getAttribute('aria-pressed')).toBe('true');
  });

  it('light sets the attribute', async () => {
    await mount();
    await click('Light');
    expect(themeAttribute()).toBe('light');
  });

  /**
   * ⛔ BOTH DIRECTIONS, and this is the assertion a naive implementation fails. Setting
   * `data-theme=""` for "system" looks like it works and still matches post.css's
   * `:not([data-theme="light"])` guard — so the reader who chose light on a dark machine
   * gets dark anyway.
   */
  it('⛔ auto REMOVES the attribute rather than emptying it', async () => {
    await mount();
    await click('Dark');
    expect(themeAttribute()).toBe('dark');

    await click('Auto');
    expect(themeAttribute(), 'the attribute was left behind as an empty string').toBeNull();
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('applyChoice on its own behaves the same way', () => {
    applyChoice('dark');
    expect(themeAttribute()).toBe('dark');
    applyChoice('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});

describe('the choice is remembered', () => {
  it('⛔ writes it and reads it back on the next visit', async () => {
    await mount();
    await click('Dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    // A fresh mount, as a second page view.
    act(() => root?.unmount());
    host.remove();
    host = document.createElement('div');
    document.body.appendChild(host);
    document.documentElement.removeAttribute('data-theme');

    await mount();
    expect(themeAttribute(), 'the stored choice was not applied on mount').toBe('dark');
    expect(button('Dark').getAttribute('aria-pressed')).toBe('true');
  });

  /** ⚠️ Junk in storage is not a theme. It must fall back rather than be applied. */
  it('⛔ ignores a value it does not recognise', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'chartreuse');
    await mount();
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(button('Auto').getAttribute('aria-pressed')).toBe('true');
  });
});

describe('⛔ no storage at all — a private window', () => {
  const realStorage = window.localStorage;

  afterEach(() => {
    Object.defineProperty(window, 'localStorage', { configurable: true, value: realStorage });
  });

  /**
   * ⛔ THE BUG THIS CAUGHT. With storage throwing, the first version applied the choice
   * directly in the catch — and then the store notified, `getSnapshot` re-read storage,
   * got nothing, and the effect reapplied `system`. Clicking Dark flashed dark and
   * reverted.
   *
   * ⚠️ localStorage throws in a private window and comes back empty when site data is
   * cleared. The choice cannot be remembered, but it must still WORK for the page I am on.
   */
  /**
   * ⛔ `vi.spyOn(window.localStorage, 'getItem')` DOES NOTHING IN JSDOM — the real method
   * still runs. I wrote these three tests with a spy, watched all three pass, and only
   * found out by probing the spy on its own:
   *
   *     getItem spy threw: false
   *     setItem spy threw: false
   *
   * So all three were exercising WORKING storage and asserted nothing about a private
   * window. *The fixture I typed is where the bug lives.* Replacing the whole property is
   * what actually throws, and the control below proves this stub bites.
   */
  function breakStorage(): void {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem() {
          throw new Error('SecurityError: storage is disabled');
        },
        setItem() {
          throw new Error('QuotaExceededError');
        },
        removeItem() {},
        clear() {},
      },
    });
  }

  /** ⭐ THE CONTROL FOR THE STUB. If this passes, the three tests below measure nothing. */
  it('⛔ the control: the stub really does throw', () => {
    breakStorage();
    expect(() => window.localStorage.getItem('x')).toThrow();
    expect(() => window.localStorage.setItem('x', 'y')).toThrow();
  });

  it('⛔ the choice still applies, and stays applied', async () => {
    breakStorage();
    await mount();

    await click('Dark');
    expect(themeAttribute(), 'the choice reverted because storage could not hold it').toBe(
      'dark',
    );
    expect(button('Dark').getAttribute('aria-pressed')).toBe('true');
  });

  it('⛔ and going back to auto still works', async () => {
    breakStorage();
    await mount();
    await click('Dark');
    await click('Auto');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('mounting with unreadable storage does not throw', async () => {
    breakStorage();
    await expect(mount()).resolves.toBeUndefined();
    expect(button('Auto').getAttribute('aria-pressed')).toBe('true');
  });
});

describe('⛔ the server render cannot see storage', () => {
  /**
   * ⛔ The server has no localStorage, so its snapshot must be `system` — anything else is
   * a hydration mismatch. This is also where the flash comes from, and the amendment
   * accepts it rather than paying for it with a cookie that would vary the response and
   * break an hour of edge caching.
   */
  it('renders the Auto option as the pressed one on the server', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    const html = renderToStaticMarkup(<ThemeChoice />);

    // ⭐ The control: it rendered something with all three buttons.
    expect(html).toContain('Auto');
    expect(html).toContain('Dark');
    expect(html.match(/aria-pressed="true"/g) ?? []).toHaveLength(1);

    const auto = html.slice(0, html.indexOf('Auto'));
    expect(auto, 'the server render depended on stored state').toContain('aria-pressed="true"');
  });

  /** ⚠️ And it must not have touched the document while rendering. */
  it('sets no attribute during a server render', () => {
    renderToStaticMarkup(<ThemeChoice />);
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});
