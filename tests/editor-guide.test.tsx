// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { ADMIN_CSS } from '../src/admin/css';
import { NOT_YET } from '../src/editor/reference';

/**
 * ⭐ Issue #147. The formatting reference was a COLLAPSED panel below the
 * editor, listing keystrokes and showing nothing — so looking something up meant
 * scrolling away from what I was writing, and `## then a space` says nothing
 * about what I get.
 *
 * ⛔ Issue #184 moved it again, and REVERSED one of #147's assertions on
 * purpose. It sat in a 17rem grid track beside the editor, which cost the
 * writing column a third of a 52rem page whether I was reading it or not — and
 * collapsing it gave nothing back, because the track stayed. It is now a strip
 * docked to the bottom of the window, so it takes no width at all, and it is
 * CLOSED on first render: an open 40vh panel over the page on every load is the
 * space problem again with a different edge.
 *
 * ⚠️ What #147 won is kept and asserted below — opened, the entries are there
 * and every one of them shows an effect.
 */

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));
const { EditorGuide } = await import('../src/editor/EditorGuide');

let root: Root | undefined;
let page: HTMLElement;

function mountGuide(): HTMLElement {
  document.head.innerHTML = `<style>${ADMIN_CSS}</style>`;
  document.body.innerHTML = '<div class="admin"><main class="wide"></main></div>';
  page = document.body.firstElementChild as HTMLElement;
  const host = page.querySelector('main') as HTMLElement;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  act(() => {
    root = createRoot(host);
    root.render(<EditorGuide hints={[]} />);
  });
  return page;
}

function toggle(): void {
  const button = page.querySelector<HTMLButtonElement>('.guidetoggle');
  if (!button) throw new Error('no toggle to press');
  act(() => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/** Opened, which is the state every assertion about the CONTENT needs. */
function guide(): HTMLElement {
  mountGuide();
  toggle();
  return page;
}

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.className = '';
  document.body.innerHTML = '';
});

describe('the reference opens over the page, and closes again', () => {
  /**
   * ⛔ BOTH DIRECTIONS, in one test. A strip that showed nothing whatever I did
   * and a strip that was always open both satisfy "it does not cost the editor
   * any width", and the second is the one I would actually notice.
   */
  it('⛔ closed on first render, and the entries appear when it is opened', () => {
    const root = mountGuide();
    expect(root.querySelector('.guidetoggle'), 'no way to open it at all').not.toBeNull();
    expect(root.querySelector('.guidebody'), 'it opened by itself').toBeNull();
    expect(root.querySelectorAll('.refentry').length).toBe(0);

    toggle();
    expect(root.querySelector('.guidebody')).not.toBeNull();
    expect(root.querySelectorAll('.refentry').length).toBeGreaterThanOrEqual(15);

    toggle();
    expect(root.querySelectorAll('.refentry').length).toBe(0);
  });

  /**
   * ⛔ The room the page reserves for the strip, so it cannot cover the publish
   * buttons — the one thing at the bottom of this form. The class is what the
   * stylesheet keys the extra padding off, so this is the mechanism, read where
   * it is USED rather than where it is declared.
   */
  it('⛔ marks the page while it is open, so the form reserves the room', () => {
    mountGuide();
    expect(document.body.classList.contains('guide-open')).toBe(false);

    toggle();
    expect(document.body.classList.contains('guide-open')).toBe(true);

    toggle();
    expect(document.body.classList.contains('guide-open')).toBe(false);
  });

  it('and the page gets more room when it is open than when it is not', () => {
    mountGuide();
    const shut = getComputedStyle(page.querySelector('main') as HTMLElement).paddingBottom;
    toggle();
    const open = getComputedStyle(page.querySelector('main') as HTMLElement).paddingBottom;

    // ⚠️ jsdom does resolve this cascade, so these are real computed values -
    // and they must DIFFER, which a missing body.guide-open rule would not.
    expect(shut).not.toBe('');
    expect(open).not.toBe(shut);
  });

  it('and each entry shows an effect, not only a keystroke', () => {
    const root = guide();
    const entries = [...root.querySelectorAll('.refentry')];

    /**
     * ⛔ Non-empty FIRST. I collapsed the panel by default to watch this fail
     * and it stayed green: with no entries rendered, "none of them lack an
     * example" is `[] === []`. A control that asserts an empty result is the
     * easiest one in this repo to get right for the wrong reason.
     */
    expect(entries.length, 'no entries rendered at all').toBeGreaterThanOrEqual(15);

    const withoutExample = entries.filter((e) => !e.querySelector('.refexample'));
    expect(withoutExample.map((e) => e.querySelector('dt')?.textContent)).toEqual([]);
  });

  /**
   * ⛔ The half that must not be lost. "Not available yet" is the more valuable
   * list and the reason #69 exists — "not built" and "I typed it wrong" looked
   * identical, and that cost real time.
   */
  it('and still says, as plainly, what it cannot do', () => {
    const root = guide();
    expect(root.textContent).toContain('Not available yet');
    for (const feature of NOT_YET) {
      expect(root.textContent, `${feature.feature} is no longer listed`).toContain(feature.feature);
    }
    expect(NOT_YET.length, 'the control - there is something to list').toBeGreaterThan(0);
  });

  it('and still warns that it is not markdown', () => {
    expect(guide().textContent).toMatch(/not markdown/i);
  });
});

describe('the examples are styled by the canvas rules', () => {
  /**
   * ⛔ The examples render inside `.prose`, the container the editor canvas
   * uses, so they are styled by exactly the rules the canvas is styled by. An
   * example drawn some other way would show an effect the editor does not
   * produce, which is worse than showing nothing.
   *
   * ⚠️ `.refexample` overrides the canvas's SIZING — a 22rem min-height per
   * example would be absurd. This asserts the overrides did not take the
   * appearance with them.
   */
  it('a blockquote example keeps the canvas blockquote border', () => {
    document.head.innerHTML = `<style>${ADMIN_CSS}</style>`;
    document.body.innerHTML =
      '<div class="admin"><dd class="prose refexample"><blockquote><p>q</p></blockquote></dd></div>';
    const quote = document.querySelector('blockquote')!;
    expect(getComputedStyle(quote).borderLeftStyle).toBe('solid');
  });

  it('but not its 22rem min-height', () => {
    document.head.innerHTML = `<style>${ADMIN_CSS}</style>`;
    document.body.innerHTML = '<div class="admin"><dd class="prose refexample"><p>x</p></dd></div>';
    const example = document.querySelector('.refexample')!;
    expect(getComputedStyle(example).minHeight).toBe('0px');
  });

  /**
   * ⛔ The control for both: a plain `.prose` that is NOT an example must still
   * carry the canvas sizing. Otherwise the override above is not an override —
   * the canvas rule simply is not there, and the first test passes for the wrong
   * reason.
   */
  it('and a plain canvas .prose still does have it', () => {
    document.head.innerHTML = `<style>${ADMIN_CSS}</style>`;
    document.body.innerHTML = '<div class="admin"><div class="prose"><p>x</p></div></div>';
    const canvas = document.querySelector('.prose')!;
    // jsdom resolves rem against the 16px default root size.
    expect(getComputedStyle(canvas).minHeight).toBe('352px');
  });
});

describe('the strip is out of the layout', () => {
  /**
   * ⚠️ jsdom does no layout, so this asserts the rule is declared, not that the
   * editor is visibly wider. The defect was a GRID TRACK, though, so the closest
   * a test can get to the result is that no such track exists any more.
   */
  it('⛔ there is no writing grid left to take the width', () => {
    expect(ADMIN_CSS).not.toMatch(/\.writing\s*\{/);
    expect(ADMIN_CSS).not.toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)\s*17rem/);
  });

  it('⛔ and the control - the stylesheet is real and still has grids in it', () => {
    // Otherwise "no .writing rule" is also true of an empty string.
    expect(ADMIN_CSS.length).toBeGreaterThan(5000);
    expect(ADMIN_CSS).toMatch(/grid-template-columns:/);
  });

  it('the reference is fixed to the bottom of the window', () => {
    const rule = ADMIN_CSS.match(/\.guide \{([^}]*)\}/)?.[1] ?? '';
    expect(rule, 'no .guide rule at all').not.toBe('');
    expect(rule).toMatch(/position:\s*fixed/);
    expect(rule).toMatch(/bottom:\s*0/);
  });

  /**
   * ⛔ Under the toolbar's pop-outs. The emoji grid and the maths box are
   * transient panels I just opened; on a short window they can reach this far
   * down, and a permanent strip drawn on top of one is a panel I cannot use.
   *
   * ⛔ THIS TEST USED TO COMPARE THE WRONG PAIR, and #213 is what exposed it. It
   * put `.guide`'s z-index against `.toolbar .emojigrid`'s — 10 against 20 — which
   * was right only while `.toolbar` was `position: relative` with NO z-index and so
   * created no stacking context.
   *
   * #213 made the toolbar `position: sticky; z-index: 20`. A positioned element
   * with a z-index creates a stacking context, so the panels' own 20 became LOCAL
   * to the toolbar and stopped being comparable with anything outside it. What
   * decides whether a panel paints over the strip is now the TOOLBAR's number.
   *
   * ⚠️ Measured, not reasoned: I set the toolbar to z-index 5 — below the strip, so
   * every panel would be buried under it — and all thirteen tests in this file
   * passed. The comparison was true and meaningless.
   *
   * ⭐ So it compares the stacking-context root with the strip, and asserts the
   * root really is one. Comments are stripped first: the prose above names both
   * numbers, and a regex over the file would happily read them out of a sentence.
   */
  it('⛔ sits ABOVE the toolbar, and BELOW it while a panel is open', () => {
    const css = ADMIN_CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    const ruleFor = (selector: string) =>
      css.match(new RegExp(`${selector} \\{([^}]*)\\}`))?.[1] ?? '';
    const zIndexIn = (rule: string) => {
      const found = rule.match(/z-index:\s*(\d+)/)?.[1];
      return found === undefined ? null : Number(found);
    };

    const stripRule = ruleFor('\\.guide');
    const toolbarRule = ruleFor('\\.toolbar');
    const panelRule = ruleFor('\\.toolbar \\.emojigrid');

    // ⛔ The control: every rule has to exist, or the comparisons below are between
    // things that are not there.
    expect(stripRule, 'no .guide rule at all').not.toBe('');
    expect(toolbarRule, 'no .toolbar rule at all').not.toBe('');
    expect(panelRule, 'no .toolbar .emojigrid rule at all').not.toBe('');

    /**
     * ⛔ The toolbar must actually BE a stacking-context root, or its z-index is
     * not the number that governs its children and this whole test is looking in
     * the wrong place again. Positioned plus a numeric z-index is what makes one.
     */
    expect(toolbarRule, 'the toolbar is not positioned').toMatch(
      /position:\s*(sticky|relative|absolute|fixed)/,
    );

    const strip = zIndexIn(stripRule);
    const toolbar = zIndexIn(toolbarRule);
    expect(strip, 'the strip declares no z-index').not.toBeNull();
    expect(toolbar, 'the toolbar declares no z-index, so it roots no stacking context').not.toBeNull();

    /**
     * ⭐ #300. Normally the strip is ABOVE the toolbar: the post form puts five fields
     * over the editor, so on an ordinary window the toolbar starts under the strip and
     * at 10 against 20 it was painted over it. Measured at 1366x768 in Chromium.
     */
    expect(strip as number).toBeGreaterThan(toolbar as number);

    // ⭐ ...and drops BELOW it exactly while a panel exists, which is what the panels
    // inherit.
    const whileOpen = css.match(/body:has\(\.toolbar :is\(([^)]*)\)\) \.guide \{([^}]*)\}/);
    expect(whileOpen, 'no rule drops the strip while a panel is open').not.toBeNull();
    expect(zIndexIn(whileOpen![2]!), 'the strip stays above an open panel').toBeLessThan(toolbar as number);

    /**
     * ⛔ Every panel must be named, or the one left out opens UNDER the strip. The list
     * is derived from the stylesheet — every absolutely-positioned child of .toolbar —
     * so adding a panel without adding it here turns this red.
     */
    const panels = [...css.matchAll(/\.toolbar \.([a-z-]+) \{[^}]*position:\s*absolute/g)].map((m) => m[1]);
    expect(panels, 'the control: the panel scan found nothing').toContain('emojigrid');
    const named = whileOpen![1]!.split(',').map((name) => name.trim().replace(/^\./, ''));
    expect([...named].sort()).toEqual([...panels].sort());

    // ⚠️ And the panels must still outrank the canvas WITHIN the toolbar, which is
    // what their own number is for now.
    expect(zIndexIn(panelRule), 'the panel declares no z-index').not.toBeNull();
  });
});
