// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { POST_STYLESHEET_FILE } from '../src/render/stylesheet';

/**
 * ⛔ #267. The site nav was 417px wide on a 390px phone, on every public page, since
 * Archive joined it — measured in Chromium against a production build. No single
 * rule was wrong: the row simply could not wrap.
 *
 * ⚠️ jsdom has no layout, so this cannot measure a width. It asserts the one
 * property that lets the row wrap SURVIVES the cascade on the real element — not
 * that the text `flex-wrap` appears somewhere in the file. The width itself was
 * measured on the built site, before and after; see the PR.
 */

const CSS = readFileSync(POST_STYLESHEET_FILE, 'utf8');

function navWith(css: string): HTMLElement {
  document.head.innerHTML = '';
  document.body.innerHTML = '<nav class="sitenav"><a href="/">Home</a><span class="themechoice"></span></nav>';
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);
  return document.querySelector<HTMLElement>('.sitenav')!;
}

describe('the site nav can wrap on a narrow screen', () => {
  it('the published stylesheet gives the real element flex-wrap: wrap', () => {
    const nav = navWith(CSS);
    expect(getComputedStyle(nav).display).toBe('flex');
    expect(getComputedStyle(nav).flexWrap).toBe('wrap');
  });

  /** ⛔ The control: the same stylesheet with the declaration removed does NOT wrap. */
  it('control: without the declaration, it is nowrap — so the reading above means something', () => {
    const broken = CSS.replace(/flex-wrap:\s*wrap;\s*(gap: 0\.5rem 1\.1rem;)/, '$1');
    expect(broken).not.toBe(CSS);
    expect(getComputedStyle(navWith(broken)).flexWrap).toBe('nowrap');
  });
});
