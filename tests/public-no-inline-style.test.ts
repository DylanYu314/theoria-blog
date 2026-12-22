import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUCKET } from '../src/app/(public)/ReadingProgress';
import { POST_STYLESHEET_FILE } from '../src/render/stylesheet';

/**
 * ⭐ Issue #114, and the gap it exposed.
 *
 * §2.4 step 6 turns inline styles into classes AT PUBLISH, so the public CSP can
 * drop 'unsafe-inline' from style-src. `hasInlineStyle()` checks the rendered
 * POST HTML - but nothing checked the app's own public components.
 *
 * ⛔ A `style={{ … }}` in a page or a component under (public) would emit an
 * inline style on every request, outside anything publish.ts ever sees, and put
 * 'unsafe-inline' straight back into the CSP Phase 7 is meant to tighten. I
 * nearly wrote one for the progress bar.
 *
 * ⚠️ Scoped to (public) on purpose. The ADMIN CSP keeps 'unsafe-inline' - the
 * editor toolbar's colour swatches genuinely need it, and the two surfaces
 * differ by design.
 */

const PUBLIC_TREE = 'src/app/(public)';

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path));
    else if (/\.tsx?$/.test(entry)) out.push(path.split(sep).join('/'));
  }
  return out;
}

const stripComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('the public tree authors no inline styles', () => {
  const files = filesUnder(PUBLIC_TREE);

  it('⛔ THE CONTROL — there are files to check', () => {
    // An empty list would make the rule below trivially true, which is
    // indistinguishable from a clean tree.
    expect(files.length).toBeGreaterThanOrEqual(4);
    expect(files.some((f) => f.endsWith('posts/[slug]/page.tsx'))).toBe(true);
  });

  it('⛔ THE RULE — no style={{ …  }} anywhere under (public)', () => {
    const offenders = files.filter((file) => /style=\{\{/.test(stripComments(readFileSync(file, 'utf8'))));
    expect(offenders).toEqual([]);
  });

  it('⛔ and no style="…" either', () => {
    const offenders = files.filter((file) => /\sstyle="/.test(stripComments(readFileSync(file, 'utf8'))));
    expect(offenders).toEqual([]);
  });
});

describe('the progress bar buckets', () => {
  const css = readFileSync(POST_STYLESHEET_FILE, 'utf8');

  it('⛔ every bucket the component can emit has a CSS rule', () => {
    /**
     * ⚠️ The reason the value is bucketed at all: a percentage cannot be a
     * class without a rule per value. If the component rounded to 1% and the
     * stylesheet carried 21 rules, the bar would simply stop moving - with no
     * inline style, no error, and every other test passing.
     */
    const missing: number[] = [];
    for (let pct = 0; pct <= 100; pct += BUCKET) {
      if (!css.includes(`.progress-bar[data-percent="${pct}"]`)) missing.push(pct);
    }
    expect(missing).toEqual([]);
  });

  it('⛔ found buckets to check — the control', () => {
    expect(BUCKET).toBeGreaterThan(0);
    expect(Math.floor(100 / BUCKET) + 1).toBe(21);
  });
});
