'use client';

import { WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { useCallback, useEffect, useSyncExternalStore } from 'react';

/**
 * ⭐ #233, ADR-0003's amendment A4. A reader's light/dark choice.
 *
 * ⛔ THREE OPTIONS, NOT TWO, and the third is the important one. "Follow my system" is
 * the default and for most readers the right answer — a two-button light/dark control can
 * get you out of it and never back, which is a setting with no undo.
 *
 * ⛔ localStorage, NOT A COOKIE, and that is the interesting constraint. A cookie would
 * let the server render the right theme on first paint with no flash — and it varies the
 * response, which breaks `s-maxage=3600` at the edge: Cloudflare would serve one reader's
 * theme to another. ⭐ The same shape as the nonce problem in #225, where a per-response
 * value cannot survive a shared cache.
 *
 * ⚠️ So the cost is a brief flash of the system theme for the minority who override it.
 * The amendment accepts that rather than paying for it with the edge cache.
 *
 * ⚠️ And explicitly NOT an inline pre-paint script. One would work today only because
 * #225's policy keeps `script-src 'unsafe-inline'` for Next's own RSC payload, and
 * depending on that would make this quietly blocked the day script-src tightens.
 */

export const THEME_STORAGE_KEY = 'theoria:theme';

export type ThemeChoiceValue = 'system' | 'light' | 'dark';

export const THEME_CHOICES: readonly { value: ThemeChoiceValue; label: string }[] = [
  { value: 'system', label: 'Auto' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/**
 * ⛔ THE FALLBACK EXISTS BECAUSE OF A BUG A TEST CAUGHT.
 *
 * With storage unavailable, the first version applied the choice directly in the write's
 * catch — and then `getSnapshot` re-read storage, got nothing, and the control's own state
 * stayed on `system`. The attribute said dark and the buttons said Auto.
 *
 * ⚠️ So the choice is held in memory for the page view as well. It cannot survive a
 * reload without storage, and it does not pretend to.
 */
let inMemoryChoice: ThemeChoiceValue = 'system';

/**
 * ⚠️ Every read and write is wrapped. localStorage throws in a private window and comes
 * back empty when site data is cleared, and a theme switch is not worth a blank page.
 */
export function readStoredChoice(): ThemeChoiceValue {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
    /**
     * ⛔ Storage WORKS and holds nothing usable — absent, or junk somebody typed in. The
     * answer is the system default, NOT the in-memory value.
     *
     * ⚠️ My first version returned the memory fallback here too, and a test caught it: a
     * value like `chartreuse` in working storage then resolved to whatever the last choice
     * had been. The fallback is for storage being UNAVAILABLE, which is a different thing
     * from storage being empty.
     */
    return 'system';
  } catch {
    // Storage is unavailable — this page view's own choice is the best that exists.
    return inMemoryChoice;
  }
}

/**
 * ⛔ `system` REMOVES the attribute rather than setting it to something.
 *
 * post.css guards its media query with `:root:not([data-theme="light"])`, so a
 * `data-theme=""` left behind would still match it — which is nearly right and would hide
 * the one case that matters: choosing light on a dark machine. Removing it is the only
 * value that means "no opinion".
 */
export function applyChoice(choice: ThemeChoiceValue): void {
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
}

/**
 * ⭐ A tiny external store, because that is what localStorage is.
 *
 * ⛔ The obvious shape — useState('system') plus an effect that reads storage and calls
 * setState — is what I wrote first, and `react-hooks/set-state-in-effect` objected. It was
 * right: `useSyncExternalStore` exists for exactly this, takes a separate SERVER snapshot
 * so there is no hydration mismatch by construction, and gives cross-tab sync for free
 * rather than as an afterthought.
 */
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // ⭐ Another tab changing the choice updates this one.
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/** ⚠️ Returns the same string for the same stored value, which is what the hook needs. */
const getSnapshot = (): ThemeChoiceValue => readStoredChoice();

/**
 * ⛔ `system` on the server, always. The server cannot see localStorage, so anything else
 * is a hydration mismatch — and this is where the flash comes from for the minority who
 * override their system setting. The amendment accepts that rather than paying for it with
 * a cookie and the edge cache.
 */
const getServerSnapshot = (): ThemeChoiceValue => 'system';

export function ThemeChoice({ locale = 'en' }: { locale?: Locale }) {
  const words = WORDS[locale].theme;
  const choice = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  // ⚠️ The only side effect: put the attribute on <html>. No setState, so this is not the
  // pattern the lint rule exists to catch.
  useEffect(() => {
    applyChoice(choice);
  }, [choice]);

  const choose = useCallback((next: ThemeChoiceValue) => {
    // ⭐ Memory FIRST, so the snapshot is right whether or not the write lands.
    inMemoryChoice = next;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ⚠️ No storage. It applies for this page view and is simply not remembered.
    }
    for (const listener of listeners) listener();
  }, []);

  return (
    <span className="themechoice" role="group" aria-label={words.label}>
      {THEME_CHOICES.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={choice === option.value}
          className={choice === option.value ? 'on' : undefined}
          onClick={() => choose(option.value)}
        >
          {words[option.value]}
        </button>
      ))}
    </span>
  );
}
