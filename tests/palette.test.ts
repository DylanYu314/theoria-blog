// @vitest-environment jsdom
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { savePost } from '../src/db/queries/publish';
import { paletteStylesheet, paletteValues, recordPaletteValues } from '../src/db/queries/palette';
import { renderPost, PublishRejected } from '../src/render/publish';
import { paletteCss, paletteClass, palettesUsedIn } from '../src/render/palette';
import { PALETTE_PATH, paletteHref, paletteVersion } from '../src/render/palette-url';
import type { Db } from '../src/db/client';

/**
 * ⭐ Issue #149, implementing ADR-0003. Any colour and any size, with
 * `style-src 'self'` untouched: the class is a function of the value, and the
 * rules are generated at publish into a stylesheet served from this origin.
 *
 * ⛔ THE TEST THAT MATTERS IS NOT "the class is produced". `lang`, `colspan` and
 * `display` were all on the sanitiser's allowlist and all being stripped from
 * every page, two of them for weeks, and every listed-not-rendered test passed
 * throughout. So the chain below runs a document through the REAL renderer and
 * asserts on the last stage — and then puts the generated css in a browser and
 * reads the computed colour back off the element.
 */

const docWith = (marks: Record<string, unknown>[]) => ({
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'coloured', marks }] },
  ],
});

describe('the class is a function of the value', () => {
  it('⛔ the control - a well-formed value produces a class', () => {
    expect(paletteClass('tc', '#a3b7c1')).toBe('tc-a3b7c1');
    expect(paletteClass('hl', '#FEF08A')).toBe('hl-fef08a');
    expect(paletteClass('fs', '1.25rem')).toBe('fs-1-25rem');
  });

  /**
   * ⛔ BOTH DIRECTIONS. A function that returned a class for everything would
   * look like "any colour works" and would put an unrenderable class on the page
   * — which is the failure this whole design has to avoid.
   */
  it.each([
    ['tc', 'red', 'a keyword'],
    ['tc', '#abc', 'shorthand'],
    ['tc', '#a3b7c1z', 'not hex'],
    ['tc', 'rgb(256,2,3)', 'rgb() out of range (#191 allows 0-255)'],
    ['tc', 'hsl(1,2%,3%)', 'a colour function other than rgb()'],
    ['hl', 'transparent', 'a keyword'],
    ['fs', '12px', 'px, which ignores the reader'],
    ['fs', '99rem', 'above the bound'],
    ['fs', '0.1rem', 'below the bound'],
    ['fs', '1.25', 'no unit'],
  ])('⛔ refuses %s %s (%s)', (kind, value) => {
    expect(paletteClass(kind as 'tc' | 'hl' | 'fs', value)).toBeNull();
  });

  it('⚠️ and the bounds are inclusive at both ends, so they are a real range', () => {
    expect(paletteClass('fs', '0.5rem')).toBe('fs-0-5rem');
    expect(paletteClass('fs', '4rem')).toBe('fs-4rem');
  });
});

describe('reading back what a page uses', () => {
  it('finds the derived classes', () => {
    const used = palettesUsedIn('<p class="fs-1-25rem"><span class="tc-a3b7c1">x</span></p>');
    expect(used).toEqual([
      { kind: 'fs', value: '1.25rem' },
      { kind: 'tc', value: '#a3b7c1' },
    ]);
  });

  /**
   * ⛔ And NOT the eighteen named ones. Their rules live in post.css and always
   * will — every post already published references them — so pulling `tc-red`
   * in here would write a second rule for a colour that already has one.
   */
  it('⛔ and ignores the named classes, which post.css already covers', () => {
    expect(palettesUsedIn('<span class="tc-red fs-lg hl-yellow">x</span>')).toEqual([]);
  });

  it('⛔ the control - that emptiness is about the names, not about the scan', () => {
    // ⚠️ Same html, one derived class added. An early return or a broken regex
    // would give [] here too, and the test above would read as a pass.
    expect(palettesUsedIn('<span class="tc-red tc-a3b7c1">x</span>')).toEqual([
      { kind: 'tc', value: '#a3b7c1' },
    ]);
  });

  it('deduplicates, because one colour used twice is one rule', () => {
    const used = palettesUsedIn('<b class="tc-a3b7c1">x</b><i class="tc-a3b7c1">y</i>');
    expect(used).toHaveLength(1);
  });
});

describe('the generated stylesheet and its version', () => {
  const css = paletteCss([
    { kind: 'tc', value: '#a3b7c1' },
    { kind: 'hl', value: '#fef08a' },
    { kind: 'fs', value: '1.75rem' },
  ]);

  it('⛔ the control - it produces real rules', () => {
    expect(css).toContain('.tc-a3b7c1{color:#a3b7c1}');
    expect(css).toContain('.hl-fef08a{background-color:#fef08a}');
    expect(css).toContain('.fs-1-75rem{font-size:1.75rem}');
  });

  it('⚠️ and one rule really is about 25 bytes, which is the whole argument', () => {
    expect('.tc-a3b7c1{color:#a3b7c1}'.length).toBeLessThan(30);
  });

  /**
   * ⛔ THE CACHE TRAP ADR-0003 EXISTS TO RECORD. post.css is versioned by
   * GIT_SHA and served immutable for a year, which is safe because its bytes
   * change only when the image does. This file changes when I PUBLISH, so its
   * version has to be a function of its bytes — both directions, or a version
   * that never changed would look identical to a stable one.
   */
  it('⛔ the version changes when the palette does', () => {
    const more = paletteCss([
      { kind: 'tc', value: '#a3b7c1' },
      { kind: 'hl', value: '#fef08a' },
      { kind: 'fs', value: '1.75rem' },
      { kind: 'tc', value: '#0f172a' },
    ]);
    expect(paletteVersion(more)).not.toBe(paletteVersion(css));
  });

  it('⛔ and does NOT change when it does not', () => {
    expect(paletteVersion(css)).toBe(paletteVersion(css.slice()));
    expect(paletteHref(css)).toBe(`${PALETTE_PATH}?v=${paletteVersion(css)}`);
  });

  it('an empty palette is an empty file, not a broken one', () => {
    expect(paletteCss([])).toBe('');
    // ⚠️ The control: emptiness here is the ABSENCE of values, not a filter that
    // drops everything.
    expect(paletteCss([{ kind: 'tc', value: '#a3b7c1' }])).not.toBe('');
  });

  it('⚠️ a value of the wrong shape produces no rule rather than a broken one', () => {
    expect(paletteCss([{ kind: 'tc', value: 'red' }])).toBe('');
  });
});

/**
 * ⭐ THE WHOLE CHAIN. Parse → validate → render → style-to-class → sanitise →
 * collect → generate → apply in a browser.
 */
describe('a colour I never wrote down survives to the page', () => {
  it('⛔ reaches the sanitised html, and the palette knows about it', async () => {
    const rendered = await renderPost(
      docWith([{ type: 'textStyle', attrs: { color: '#a3b7c1', fontSize: '1.75rem' } }]),
    );

    expect(rendered.html).toContain('tc-a3b7c1');
    expect(rendered.html).toContain('fs-1-75rem');
    // ⛔ And no style attribute survived, which is the property the CSP needs.
    expect(rendered.html).not.toMatch(/\sstyle=/);
    expect(rendered.palette).toEqual([
      { kind: 'fs', value: '1.75rem' },
      { kind: 'tc', value: '#a3b7c1' },
    ]);
  });

  /**
   * ⭐ THE LAST STAGE: the css in a document, and the computed colour read back
   * off the element. "The rule is in the file" is the instruction; this is the
   * result.
   */
  it('⭐ and the generated css actually colours it, in a browser', async () => {
    const rendered = await renderPost(
      docWith([{ type: 'textStyle', attrs: { color: '#a3b7c1' } }]),
    );
    document.head.innerHTML = `<style>${paletteCss(rendered.palette)}</style>`;
    document.body.innerHTML = rendered.html;

    const span = document.querySelector('.tc-a3b7c1');
    expect(span, 'the class never reached the html').not.toBeNull();
    expect(getComputedStyle(span as Element).color).toBe('rgb(163, 183, 193)');
  });

  it('⛔ the control - with the palette left out, it is NOT coloured', async () => {
    const rendered = await renderPost(
      docWith([{ type: 'textStyle', attrs: { color: '#a3b7c1' } }]),
    );
    document.head.innerHTML = '<style></style>';
    document.body.innerHTML = rendered.html;

    const span = document.querySelector('.tc-a3b7c1');
    expect(getComputedStyle(span as Element).color).not.toBe('rgb(163, 183, 193)');
  });

  /**
   * ⛔ Publishing still REJECTS a value that could not be rendered, rather than
   * shipping a class with no rule behind it.
   */
  it.each([
    ['color', 'red'],
    ['color', '#abc'],
    ['fontSize', '99rem'],
    ['fontSize', '14px'],
  ])('⛔ refuses textStyle %s=%s at publish', async (attribute, value) => {
    await expect(renderPost(docWith([{ type: 'textStyle', attrs: { [attribute]: value } }]))).rejects.toThrow(
      PublishRejected,
    );
  });
});

describe('the palette accumulates, and is never pruned', () => {
  let dir: string;
  let db: Db;
  let sqlite: BetterSqlite3.Database;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'theoria-palette-'));
    const path = join(dir, 'test.db');
    sqlite = openDatabase(path);
    applyMigrations(sqlite);
    db = createClient(path);
  });

  afterEach(() => {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** ⚠️ Returns the id, so a later call can REWRITE the post rather than add one. */
  async function publish(slug: string, colour: string, id?: string): Promise<string> {
    const doc = docWith([{ type: 'textStyle', attrs: { color: colour } }]);
    const rendered = await renderPost(doc);
    const outcome = savePost(db, {
      id, slug, locale: 'en', title: slug, summary: '',
      docJson: doc, status: 'published', rendered, now: 1000,
    });
    return outcome.id;
  }

  it('⛔ the control - it starts empty and publishing fills it', async () => {
    expect(paletteValues(db)).toEqual([]);
    await publish('first', '#a3b7c1');
    expect(paletteValues(db)).toEqual([{ kind: 'tc', value: '#a3b7c1' }]);
  });

  it('⛔ a colour stays after the post that used it is rewritten in another colour', async () => {
    const id = await publish('first', '#a3b7c1');
    await publish('first', '#0f172a', id);

    /**
     * ⛔ This is the correctness requirement, not tidiness. Rendered html is
     * stored at publish and cached at the edge for an hour, so a page
     * referencing .tc-a3b7c1 outlives the post that produced it. Drop the rule
     * and that text renders unstyled with nothing to notice.
     */
    expect(paletteValues(db).map((v) => v.value)).toEqual(['#0f172a', '#a3b7c1']);
  });

  it('the href changes when a new colour lands, and holds still when it does not', async () => {
    await publish('first', '#a3b7c1');
    const before = paletteStylesheet(db).href;

    await publish('second', '#a3b7c1');
    expect(paletteStylesheet(db).href, 'the same colour changed the url').toBe(before);

    await publish('third', '#0f172a');
    expect(paletteStylesheet(db).href).not.toBe(before);
  });

  it('the served css carries a rule for every value recorded', async () => {
    await publish('first', '#a3b7c1');
    await publish('second', '#0f172a');
    const { css } = paletteStylesheet(db);

    expect(css).toContain('.tc-a3b7c1{color:#a3b7c1}');
    expect(css).toContain('.tc-0f172a{color:#0f172a}');
  });

  it('⚠️ recording the same value twice is not an error', () => {
    recordPaletteValues(db, [{ kind: 'tc', value: '#a3b7c1' }]);
    recordPaletteValues(db, [{ kind: 'tc', value: '#a3b7c1' }]);
    expect(paletteValues(db)).toHaveLength(1);
  });
});
