// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ADMIN_CSS } from '../src/admin/css';

/**
 * ⛔ #270. Admin text boxes were width:100% PLUS their padding and border, so each ran
 * ~24px past its column (measured in a screenshot of the folder editor: list to x=909,
 * Name box to x=933). jsdom has no layout, so this reads the computed box-sizing on a
 * real element; the widths were measured in Chromium before and after.
 */
function computed(html: string, selector: string) {
  document.head.innerHTML = `<style>${ADMIN_CSS}</style>`;
  document.body.innerHTML = `<div class="admin">${html}</div>`;
  return getComputedStyle(document.querySelector(selector)!);
}

describe('admin form controls size to their column', () => {
  it.each([
    ['a text input', '<input id="x">', '#x'],
    ['a textarea', '<textarea id="x"></textarea>', '#x'],
    ['a select', '<select id="x"></select>', '#x'],
  ])('%s is border-box', (_label, html, selector) => {
    expect(computed(html, selector).boxSizing).toBe('border-box');
  });

  /** ⛔ The control: outside .admin, nothing here applies, so the reading above is the rule's. */
  it('control: the same input outside the admin is content-box', () => {
    document.head.innerHTML = `<style>${ADMIN_CSS}</style>`;
    document.body.innerHTML = '<input id="x">';
    expect(getComputedStyle(document.getElementById('x')!).boxSizing).not.toBe('border-box');
  });
});
