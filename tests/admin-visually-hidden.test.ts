// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ADMIN_CSS } from '../src/admin/css';

/**
 * ⛔ #246. A hidden file input was a full-width box hung off the page: `.admin input`
 * is width:100% and more specific than `.visually-hidden`, so it won, and the Write
 * page measured 1272px wide in a 985px window. Asserted on the computed style of a
 * real element, not on the css text.
 */

function widths(): { hidden: string; plain: string } {
  document.head.innerHTML = `<style>${ADMIN_CSS}</style>`;
  document.body.innerHTML = '<div class="admin"><input type="file" class="visually-hidden" id="h"><input id="p"></div>';
  return {
    hidden: getComputedStyle(document.getElementById('h')!).width,
    plain: getComputedStyle(document.getElementById('p')!).width,
  };
}

describe('a visually hidden input in the admin', () => {
  it('is 1px wide, and absolutely positioned', () => {
    expect(widths().hidden).toBe('1px');
    expect(getComputedStyle(document.getElementById('h')!).position).toBe('absolute');
  });

  /** ⛔ The control: the rule it has to beat really does make inputs full width. */
  it('control: an ordinary admin input is still 100%', () => {
    expect(widths().plain).toBe('100%');
  });
});
