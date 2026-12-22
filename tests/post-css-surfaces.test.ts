import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrastRatio, parseHex } from '../src/render/contrast';
import { POST_STYLESHEET_FILE } from '../src/render/stylesheet';

/**
 * ⭐ #260. In dark mode, callout text and table headers were 1.13:1 — light ink on a
 * near-white box — because those rules still used LITERAL colours, and nothing has a
 * dark value for a literal.
 *
 * ⛔ post-css-themes.test.ts checks the TOKENS: that each has a dark value and reads in
 * both themes. It never asked whether a rule USES one. This file asks that, and then
 * holds every surface that sits under text to a contrast pair in both themes.
 */

const CSS = readFileSync(POST_STYLESHEET_FILE, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const COLOUR_LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla)\(/i;

/**
 * ⚠️ The only rules allowed a literal: ones that sit on a surface which is dark in
 * BOTH themes, so a dark-mode value would be the same value. Each entry says which
 * surface — and the test below proves that surface really does not change.
 */
const ON_A_FIXED_DARK_SURFACE: [RegExp, string][] = [
  [/^\.sk-/, 'Shiki tokens, on --code-bg'],
  [/^\.skbg-/, 'Shiki backgrounds, on --code-bg'],
  [/pre button\.copy/, 'the copy button, inside a code block'],
  [/^dialog\.lightbox/, 'the lightbox, on its own black backdrop'],
];

interface Literal {
  selector: string;
  declaration: string;
}

function literalsIn(css: string): Literal[] {
  const found: Literal[] = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (match[1] ?? '').trim().replace(/\s+/g, ' ');
    if (selector.startsWith(':root') || selector.startsWith('@')) continue;
    if (ON_A_FIXED_DARK_SURFACE.some(([pattern]) => pattern.test(selector))) continue;
    for (const declaration of (match[2] ?? '').split(';')) {
      const [property, ...rest] = declaration.split(':');
      const value = rest.join(':');
      if (property?.trim().startsWith('--')) continue;
      if (COLOUR_LITERAL.test(value)) found.push({ selector, declaration: declaration.trim() });
    }
  }
  return found;
}

function tokensIn(selector: RegExp): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selector.test((match[1] ?? '').trim())) continue;
    for (const [, name, value] of (match[2] ?? '').matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      out[name!] = value!.trim();
    }
  }
  return out;
}

const LIGHT = tokensIn(/^:root$/);
const DARK = { ...LIGHT, ...tokensIn(/^:root\[data-theme="dark"\]$/) };
const THEMES = { light: LIGHT, dark: DARK };
const ratio = (a: string, b: string) => contrastRatio(parseHex(a)!, parseHex(b)!);

describe('no rule on a page surface uses a literal colour', () => {
  it('none does', () => {
    expect(literalsIn(CSS)).toEqual([]);
  });

  /** ⛔ The control. A scanner that matched nothing would pass the test above forever. */
  it('control: a literal put back on .callout-note is caught', () => {
    const broken = CSS.replace(
      /article\.post \.callout-note \{[^}]*\}/,
      'article.post .callout-note { border-color: var(--tc-blue); background: #eff6ff; }',
    );
    expect(broken).not.toBe(CSS);
    // ⚠️ Contains, not equals: this proves the scanner finds the one I planted, and
    // must not also fail when some OTHER rule has a literal — that is the test above's job.
    expect(literalsIn(broken)).toContainEqual({
      selector: 'article.post .callout-note',
      declaration: 'background: #eff6ff',
    });
  });

  it('control: an rgb() literal is caught as well as a hex one', () => {
    expect(literalsIn('article.post th { background: rgb(245, 245, 245); }')).toHaveLength(1);
  });

  /**
   * ⛔ The allowlist is only honest while its surfaces really are fixed. If a dark
   * block ever redefined --code-bg, the Shiki literals would become a dark-mode bug
   * and the allowlist would hide it.
   */
  it('the surfaces the allowlist relies on are the same in both themes', () => {
    expect(LIGHT['--code-bg']).toBeDefined();
    expect(DARK['--code-bg']).toBe(LIGHT['--code-bg']);
    expect(ratio(LIGHT['--code-bg']!, '#000000')).toBeLessThan(1.5);
  });
});

describe('every surface under text reads, in both themes', () => {
  const SURFACES = ['--surface', '--callout-note-bg', '--callout-warning-bg', '--callout-danger-bg'];

  for (const [theme, tokens] of Object.entries(THEMES)) {
    it.each(SURFACES)(`${theme}: body text on %s clears 7:1`, (surface) => {
      expect(ratio(tokens['--ink']!, tokens[surface]!)).toBeGreaterThanOrEqual(7);
    });

    it(`${theme}: --muted on the ground clears 4.5:1 (the prev/next label)`, () => {
      expect(ratio(tokens['--muted']!, tokens['--ground']!)).toBeGreaterThanOrEqual(4.5);
    });

    it(`${theme}: the maths-error red on the ground clears 4.5:1`, () => {
      expect(ratio(tokens['--tc-red']!, tokens['--ground']!)).toBeGreaterThanOrEqual(4.5);
    });
  }

  /**
   * ⛔ The bug itself, as the control: the old literals under dark ink. If this
   * stopped failing the threshold, the threshold would be measuring nothing.
   */
  it('control: the old light callout background under dark ink is far below it', () => {
    expect(ratio(DARK['--ink']!, '#eff6ff')).toBeLessThan(1.5);
  });

  it('the dark callouts are three different tints, not one', () => {
    expect(new Set([DARK['--callout-note-bg'], DARK['--callout-warning-bg'], DARK['--callout-danger-bg']]).size).toBe(3);
  });
});
