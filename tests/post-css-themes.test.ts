import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CONTRAST_TARGET,
  adjustForContrast,
  contrastRatio,
  parseHex,
} from '../src/render/contrast';
import { POST_STYLESHEET_FILE } from '../src/render/stylesheet';

/**
 * ⭐ Issue #233, ADR-0003's amendment A3 and A4.
 *
 * ⛔ THE DARK VALUES ARE DERIVED, NOT HAND-PICKED, and the amendment says why: two
 * derivations — one formula, one taste — is two rules where either can be deleted with
 * nothing going red. So this file re-runs `adjustForContrast` against the values
 * committed in post.css, which is #148's emoji-dataset answer: *a generated file is a
 * file that can drift from its generator.*
 *
 * ⛔ AND THE TWO DARK BLOCKS ARE DUPLICATES BY NECESSITY. A CSS selector list cannot
 * span a media query, so the unstamped state and the explicit-choice state need separate
 * blocks with the same contents. Two copies drift — the callout colours already have a
 * drift detector for exactly this — so the blocks are held identical here.
 *
 * ⚠️ Comments are stripped first. The prose in that file names `#17171a`, `4.5:1` and
 * `data-theme="light"`, and a substring match over it would pass against a deleted rule.
 */

const RAW = readFileSync(POST_STYLESHEET_FILE, 'utf8');
const CSS = RAW.replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of the first block whose selector matches, as a token map. */
function tokensIn(selectorPattern: RegExp): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (match[1] ?? '').trim();
    if (!selectorPattern.test(selector)) continue;
    for (const declaration of (match[2] ?? '').split(';')) {
      const [property, ...rest] = declaration.split(':');
      const name = (property ?? '').trim();
      if (name.startsWith('--')) out[name] = rest.join(':').trim();
    }
  }
  return out;
}

const LIGHT = tokensIn(/^:root$/);
const DARK_SYSTEM = tokensIn(/^:root:not\(\[data-theme="light"\]\)$/);
const DARK_CHOSEN = tokensIn(/^:root\[data-theme="dark"\]$/);

const TEXT_TOKENS = ['--tc-red', '--tc-orange', '--tc-green', '--tc-blue', '--tc-purple', '--tc-grey'];
const HIGHLIGHT_TOKENS = ['--hl-yellow', '--hl-green', '--hl-blue', '--hl-pink', '--hl-grey'];

const ratio = (a: string, b: string) => contrastRatio(parseHex(a)!, parseHex(b)!);

describe('the stylesheet parses at all', () => {
  /**
   * ⭐ THE CONTROL FOR EVERY TEST BELOW. A regex that stopped matching finds no tokens,
   * and "every dark token is legible" is then trivially true of an empty set — which is
   * indistinguishable from a stylesheet with no theme in it.
   */
  it('⛔ found three real blocks of tokens', () => {
    expect(Object.keys(LIGHT).length, 'no :root tokens found').toBeGreaterThan(15);
    expect(Object.keys(DARK_SYSTEM).length, 'no system-dark block found').toBeGreaterThan(15);
    expect(Object.keys(DARK_CHOSEN).length, 'no chosen-dark block found').toBeGreaterThan(15);
  });

  /** ⚠️ And the comment stripper did not eat the file. */
  it('stripping comments left the rules', () => {
    expect(CSS.length).toBeGreaterThan(2000);
    expect(RAW.length).toBeGreaterThan(CSS.length);
  });
});

describe('⛔ the two dark blocks cannot drift', () => {
  it('⛔ define exactly the same tokens', () => {
    expect(Object.keys(DARK_SYSTEM).sort()).toEqual(Object.keys(DARK_CHOSEN).sort());
  });

  it('⛔ with exactly the same values', () => {
    expect(DARK_SYSTEM).toEqual(DARK_CHOSEN);
  });

  /**
   * ⛔ THE BUG THE AMENDMENT WARNS ABOUT BY NAME: a colour whose only definition sits
   * inside a media or [data-theme] block never applies in the third state — a reader who
   * has made no explicit choice on a LIGHT system — and the page then renders one
   * theme's text on the other theme's ground.
   */
  it('⛔ and define nothing the bare :root does not', () => {
    for (const name of Object.keys(DARK_SYSTEM)) {
      expect(LIGHT[name], `${name} is defined only in a dark block`).toBeDefined();
    }
  });

  /**
   * ⛔ The media query MUST be guarded. Without `:not([data-theme="light"])`, somebody
   * who chose light on a dark machine gets dark anyway — the override fails in exactly
   * one of its two directions, which is the half nobody tests.
   */
  it('⛔ the system block is guarded against an explicit light choice', () => {
    expect(CSS).toMatch(/@media\s*\(prefers-color-scheme:\s*dark\)/);
    expect(CSS).toMatch(/:root:not\(\[data-theme="light"\]\)/);
  });
});

describe('⛔ the committed dark values match the generator', () => {
  it.each(TEXT_TOKENS)('%s is adjustForContrast(light, ground)', (token) => {
    const light = LIGHT[token]!;
    const committed = DARK_SYSTEM[token]!;
    expect(light, `${token} has no light value`).toMatch(/^#[0-9a-f]{6}$/);

    const derived = adjustForContrast(light, DARK_SYSTEM['--ground']!);
    expect(committed, `${token} has drifted from the generator`).toBe(derived);
  });

  it.each(HIGHLIGHT_TOKENS)('%s is adjustForContrast(light, ink)', (token) => {
    const light = LIGHT[token]!;
    const committed = DARK_SYSTEM[token]!;
    const derived = adjustForContrast(light, DARK_SYSTEM['--ink']!);
    expect(committed, `${token} has drifted from the generator`).toBe(derived);
  });

  /**
   * ⭐ THE CANARY, the way #148's generator test has one. If the comparison above could
   * not tell two different values apart, every assertion in it would pass against
   * anything — so this proves the derivation produces something OTHER than the committed
   * value when handed a different input.
   */
  it('⛔ the canary: the comparison can tell two values apart', () => {
    const wrong = adjustForContrast('#000080', DARK_SYSTEM['--ground']!);
    expect(wrong).not.toBe(DARK_SYSTEM['--tc-blue']);
    expect(wrong).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('⛔ every colour is legible in the theme it belongs to', () => {
  /** ⚠️ The assertion is a RATIO. "The block defines --tc-blue" proves nothing. */
  it.each(TEXT_TOKENS)('%s reads on the dark ground', (token) => {
    expect(ratio(DARK_SYSTEM[token]!, DARK_SYSTEM['--ground']!)).toBeGreaterThanOrEqual(
      CONTRAST_TARGET,
    );
  });

  it.each(HIGHLIGHT_TOKENS)('the dark ink reads on %s', (token) => {
    expect(ratio(DARK_SYSTEM['--ink']!, DARK_SYSTEM[token]!)).toBeGreaterThanOrEqual(
      CONTRAST_TARGET,
    );
  });

  /**
   * ⛔ BOTH THEMES. Light must not regress: a change that fixes dark by lightening the
   * shared tokens breaks the light page, and a test that only ever reads the dark block
   * cannot see it. The amendment names this.
   */
  it.each(TEXT_TOKENS)('%s still reads on the light ground', (token) => {
    expect(ratio(LIGHT[token]!, LIGHT['--ground']!)).toBeGreaterThanOrEqual(CONTRAST_TARGET);
  });

  it.each(HIGHLIGHT_TOKENS)('the light ink still reads on %s', (token) => {
    expect(ratio(LIGHT['--ink']!, LIGHT[token]!)).toBeGreaterThanOrEqual(CONTRAST_TARGET);
  });

  /** And the page's own text and links, in both themes. */
  it.each(['--ink', '--muted', '--link'])('%s reads in both themes', (token) => {
    expect(ratio(LIGHT[token]!, LIGHT['--ground']!), `light ${token}`).toBeGreaterThanOrEqual(3);
    expect(ratio(DARK_SYSTEM[token]!, DARK_SYSTEM['--ground']!), `dark ${token}`).toBeGreaterThanOrEqual(3);
  });
});

describe('⛔ no colour is left as a literal where a token should be', () => {
  /**
   * ⛔ Every `var(--x)` the stylesheet USES must be defined in the bare :root. An
   * undefined custom property does not error — the declaration is simply dropped and the
   * element renders with no colour at all, which is the silent failure this whole
   * restructure is meant to prevent.
   */
  it('every var() referenced is defined', () => {
    const used = new Set<string>();
    for (const match of CSS.matchAll(/var\((--[a-z0-9-]+)\)/g)) used.add(match[1]!);

    // ⭐ The control: it has to have found some, or an empty set satisfies everything.
    expect(used.size, 'no var() references found at all').toBeGreaterThan(8);

    for (const name of used) {
      expect(LIGHT[name], `${name} is used but never defined on :root`).toBeDefined();
    }
  });

  /** ⚠️ And the named classes go through their tokens, not through literals. */
  it.each([...TEXT_TOKENS, ...HIGHLIGHT_TOKENS])('the class for %s uses var()', (token) => {
    const className = `.${token.slice(2)}`;
    const rule = CSS.match(new RegExp(`\\${className}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
    expect(rule, `no ${className} rule at all`).not.toBe('');
    expect(rule).toContain(`var(${token})`);
  });
});
