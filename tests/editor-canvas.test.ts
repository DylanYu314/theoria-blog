// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { editorExtensions } from '../src/editor/extensions';
import { EDITOR_ATTRIBUTES } from '../src/editor/editor-props';
import { ADMIN_CSS } from '../src/admin/css';
import { POST_STYLESHEET_FILE } from '../src/render/stylesheet';

/**
 * ⭐ Issue #142. Callouts, tables and collapsible sections were being inserted
 * perfectly and drawing NOTHING: the admin stylesheet had no rule for any of
 * them, so a callout looked like an ordinary paragraph and a freshly inserted
 * 3×3 table looked like three blank lines.
 *
 * ⛔ A REAL EDITOR, not markup I typed. Every assertion below reads the computed
 * style of DOM that Tiptap actually produced, with the same `editorProps` the
 * app passes. The version of this file I wrote first used hand-written markup
 * taken from the extension source, and the real DOM disagreed with it twice -
 * the details summary is a <summary>, not `div[data-type="detailsSummary"]`, and
 * the table arrives with a <colgroup> carrying inline min-widths. Both would
 * have produced a green test over a still-invisible editor.
 */

/**
 * The `content` the details toggle's ::before declares, or '' if there is none.
 * ⚠️ Text, not computed style - see the test that uses it for why.
 */
function markerContent(css: string): string {
  const match = css.match(/\[data-type="details"\]\s*>\s*button::before\s*\{([^}]*)\}/);
  return match?.[1]?.match(/content:\s*"([^"]*)"/)?.[1] ?? '';
}

function run(fn: (editor: Editor) => void): HTMLElement {
  const mount = document.createElement('div');
  mount.className = 'admin';
  document.head.innerHTML = `<style>${ADMIN_CSS}</style>`;
  document.body.innerHTML = '';
  document.body.appendChild(mount);
  const host = document.createElement('div');
  mount.appendChild(host);
  const instance = new Editor({
    element: host,
    extensions: editorExtensions,
    content: '<p>hello</p>',
    editorProps: { attributes: { ...EDITOR_ATTRIBUTES } },
  });
  fn(instance);
  return mount;
}

beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('the editor canvas draws what it inserts', () => {
  it('a callout has a visible left border and a tinted ground', () => {
    const mount = run((e) => e.chain().focus().toggleWrap('callout', { kind: 'note' }).run());
    const aside = mount.querySelector('aside.callout')!;
    expect(aside).not.toBeNull();
    const style = getComputedStyle(aside);
    expect(style.borderLeftStyle).toBe('solid');
    expect(style.borderLeftWidth).toBe('4px');
    expect(style.backgroundColor).not.toBe('');
    expect(style.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
  });

  /**
   * ⚠️ A fixture that fails only the rule it is testing. A paragraph OUTSIDE the
   * callout must not pick the border up, or one catastrophically broad selector
   * would pass the test above.
   */
  it('and an ordinary paragraph does not', () => {
    const mount = run((e) => e.chain().focus().toggleWrap('callout', { kind: 'note' }).run());
    const outside = [...mount.querySelectorAll('p')].find((p) => !p.closest('aside'));
    expect(outside).toBeDefined();
    expect(getComputedStyle(outside!).borderLeftStyle).not.toBe('solid');
  });

  /** ⛔ Three kinds that look identical are one kind with three names. */
  it('the three callout kinds are visibly different from each other', () => {
    const colours = (['note', 'warning', 'danger'] as const).map((kind) => {
      const mount = run((e) => e.chain().focus().toggleWrap('callout', { kind }).run());
      const aside = mount.querySelector('aside.callout')!;
      expect(aside.className).toContain(`callout-${kind}`);
      return getComputedStyle(aside).borderLeftColor;
    });
    expect(new Set(colours).size).toBe(3);
  });

  it('a table cell has borders', () => {
    const mount = run((e) =>
      e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
    );
    const cell = mount.querySelector('td')!;
    expect(cell).not.toBeNull();
    const style = getComputedStyle(cell);
    expect(style.borderTopStyle).toBe('solid');
    expect(style.borderTopWidth).toBe('1px');
  });

  /**
   * ⛔ The case that made the table button useless. A newly inserted table is
   * ENTIRELY empty, and an empty cell has no content and therefore no size -
   * so the one moment I need to see that a table arrived is the one moment it
   * had nothing to draw.
   */
  it('an empty cell still takes up space', () => {
    const mount = run((e) =>
      e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
    );
    const cell = mount.querySelector('td')!;
    expect(cell.textContent?.trim()).toBe('');

    /**
     * ⚠️ Compared against 25px on purpose, not against nothing: Tiptap emits a
     * <colgroup> whose columns carry `min-width: 25px` inline even with
     * resizable off. A rule narrower than that would be there and still leave
     * the table collapsed, which is indistinguishable from no rule at all.
     */
    expect(parseFloat(getComputedStyle(cell).minWidth)).toBeGreaterThan(25);
  });

  /**
   * ⛔ The collapsible section, which was the worst of the three. Tiptap's node
   * view builds a <button> whose default renderer sets only an aria-label - no
   * text at all - and `.admin button` painted it as a solid black rectangle with
   * nothing in it.
   */
  it('the details toggle is a marker, not a solid black slab', () => {
    const mount = run((e) => e.chain().focus().setDetails().run());
    const toggle = mount.querySelector('[data-type="details"] > button')!;
    expect(toggle).not.toBeNull();
    expect(toggle.textContent).toBe('');

    const style = getComputedStyle(toggle);
    // The admin button is #1c1c1c on #1c1c1c with 1.1rem of padding.
    expect(style.backgroundColor).not.toBe('rgb(28, 28, 28)');
    expect(style.borderTopStyle).toBe('none');
    expect(style.paddingLeft).toBe('0px');

  });

  /**
   * ⛔ And the button must still be THERE. Every assertion above is satisfied by
   * a button that is simply invisible, which is no better than a black slab.
   *
   * ⚠️ THIS ONE READS THE RULE, NOT THE RESULT, and that is a downgrade I am
   * making knowingly. I wrote it as `getComputedStyle(toggle, '::before')`
   * first, and deleting the whole `content` declaration left it GREEN: jsdom
   * does not implement pseudo-element styles and returns `"normal"` for a
   * styled and an unstyled element alike. The assertion had no way to fail.
   *
   * So it asserts the declaration exists, which CAN fail, and the control below
   * proves the matcher is able to miss. Seeing the triangle is a job for a real
   * browser, and nothing here should claim otherwise.
   */
  it('and it declares a marker to draw in its place', () => {
    expect(markerContent(ADMIN_CSS)).toMatch(/\\25B8/);
  });

  it('and the matcher for it can come back empty', () => {
    expect(markerContent('.something-else::before { content: "x"; }')).toBe('');
  });

  it('and the details block itself is outlined', () => {
    const mount = run((e) => e.chain().focus().setDetails().run());
    const details = mount.querySelector('[data-type="details"]')!;
    expect(getComputedStyle(details).borderTopStyle).toBe('solid');
  });

  /** ⚠️ A <summary>, which is what the editor really emits - not a div. */
  it('the summary is set apart from the content', () => {
    const mount = run((e) => e.chain().focus().setDetails().run());
    const summary = mount.querySelector('[data-type="details"] summary')!;
    expect(summary).not.toBeNull();
    expect(getComputedStyle(summary).fontWeight).toBe('600');
  });
});

/**
 * ⛔ THE SECOND COPY NEEDS A DETECTOR.
 *
 * The canvas cannot load post.css - that file styles bare `body`, `h1` and `a`,
 * which the admin UI also uses - so these colours exist twice. Two copies drift,
 * and drift here means the editor quietly stops agreeing with the page.
 */
describe('the canvas and the published page agree on colour', () => {
  const postCss = readFileSync(POST_STYLESHEET_FILE, 'utf8');

  /** The bare `:root` block's tokens — the light theme. */
  const LIGHT = Object.fromEntries(
    [...(postCss.replace(/\/\*[\s\S]*?\*\//g, '').match(/(?:^|\n):root\s*\{([^}]*)\}/)?.[1] ?? '').matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)]
      .map((m) => [m[1]!, m[2]!.trim()]),
  );
  const resolveLight = (value: string | undefined) =>
    value?.replace(/var\((--[a-z0-9-]+)\)/g, (_all, name: string) => LIGHT[name] ?? `UNDEFINED ${name}`);

  it('reads the light tokens it resolves against — the control for the resolver', () => {
    expect(LIGHT['--tc-blue']).toBe('#1d4ed8');
    expect(LIGHT['--callout-note-bg']).toBe('#eff6ff');
    expect(resolveLight('1px solid var(--tc-red)')).toBe('1px solid #b91c1c');
  });

  /** Declarations of the last rule whose selector ends with `suffix`. */
  function declarations(css: string, suffix: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selectors = (match[1] ?? '').split(',').map((s) => s.trim());
      if (!selectors.some((s) => s.endsWith(suffix))) continue;
      for (const declaration of (match[2] ?? '').split(';')) {
        const [property, ...rest] = declaration.split(':');
        if (property && rest.length) out[property.trim()] = rest.join(':').trim();
      }
    }
    return out;
  }

  it.each(['.callout-note', '.callout-warning', '.callout-danger'])(
    '%s matches',
    (suffix) => {
      const published = declarations(postCss, suffix);
      const canvas = declarations(ADMIN_CSS, suffix);

      /**
       * ⭐ Non-empty FIRST. Comparing two empty objects passes perfectly and
       * measures nothing - and an extractor that silently matches no rule is
       * exactly how that happens.
       */
      expect(Object.keys(published).length).toBeGreaterThan(0);
      expect(Object.keys(canvas).length).toBeGreaterThan(0);
      // ⚠️ #260 moved the published rule onto tokens. The canvas is the LIGHT theme
      // only, so the published value is resolved against the light tokens first —
      // comparing the result, not the spelling.
      expect(canvas['border-color']).toBe(resolveLight(published['border-color']));
      expect(canvas.background).toBe(resolveLight(published.background));
    },
  );

  it('the extractor really can tell two rules apart', () => {
    // ⛔ The control for the control. If this passed, every comparison above
    // would be comparing something to itself.
    const note = declarations(postCss, '.callout-note');
    const danger = declarations(postCss, '.callout-danger');
    expect(note['border-color']).not.toBe(danger['border-color']);
  });
});

/**
 * ⭐ The toolbar's pop-out panels, and where they open.
 *
 * ⛔ #201 REPLACED WHAT THIS USED TO ASSERT. It required each panel to declare
 * max-width: calc(100vw - 2rem), and that mitigation did not work: the panels were
 * absolutely positioned at left: 0 inside their own BUTTON, which sits wherever a
 * wrapping toolbar happens to put it. The image panel opened near the right-hand
 * end and was cut in half off the page with that max-width in force, because a
 * max-width constrains a panel's WIDTH and the problem was its POSITION.
 *
 * ⭐ So the panels are anchored to the TOOLBAR now, and the bound that matters is
 * relative to that containing block rather than to the viewport.
 *
 * ⚠️ These are DECLARATIONS. jsdom does no layout, so nothing here can tell me a
 * panel fits. editor-image-caption.test.tsx asserts the same property as a RESULT
 * for the image panel — it renders the real toolbar with this real stylesheet and
 * walks up to the element the panel is positioned against — and that is also where
 * the .toolbar anchor itself is held. These two cover the emoji and maths panels,
 * which no rendered test opens.
 *
 * ⛔ Comments are stripped first. Every sentence above names left: 0, 100vw and
 * position: relative, and a substring match against the prose would pass against a
 * deleted rule.
 */
describe('the toolbar panels cannot open off the edge', () => {
  const CSS = ADMIN_CSS.replace(/\/\*[\s\S]*?\*\//g, '');

  const ruleFor = (selector: string): string =>
    CSS.match(new RegExp(`\\.toolbar \\.${selector} \\{([^}]*)\\}`))?.[1] ?? '';

  /**
   * ⭐ #185. The category row scrolls sideways rather than wrapping: ten tabs
   * wrapping to a second line would push the grid down by a line the moment the
   * dataset arrives, which is the reflow the disabled placeholders exist to
   * avoid.
   */
  it('.emojicats scrolls sideways instead of wrapping', () => {
    const rule = ruleFor('emojicats');
    expect(rule, 'no .toolbar .emojicats rule at all').not.toBe('');
    expect(rule).toMatch(/overflow-x:\s*auto/);
    expect(rule).not.toMatch(/flex-wrap:\s*wrap/);
  });

  it.each(['emojigrid', 'mathform'])(
    '.%s is bounded by its containing block, not the viewport',
    (panel) => {
      const rule = ruleFor(panel);
      // ⛔ The control: the rule must exist at all, or every assertion below is
      // true of a selector that matches nothing.
      expect(rule, `no .toolbar .${panel} rule at all`).not.toBe('');
      expect(rule).toMatch(/max-width:\s*calc\(100%/);
      // ⛔ 100vw is the viewport, which is what the panel was already bounded by
      // while it hung off the right of the page.
      expect(rule).not.toMatch(/100vw/);
    },
  );

  /**
   * ⛔ The wrappers are the actual bug. A `position` on one of these makes the
   * panel inside it resolve against a button whose place in a wrapping toolbar
   * nothing controls.
   */
  it.each(['emojipanel', 'mathpanel'])('.%s establishes no containing block', (wrapper) => {
    const rule = ruleFor(wrapper);
    expect(rule, `no .toolbar .${wrapper} rule at all`).not.toBe('');
    // ⭐ The control: the rule has to still be doing its own job, or "no position"
    // is true of a rule someone emptied.
    expect(rule).toMatch(/display:\s*inline/);
    expect(rule).not.toMatch(/position:/);
  });
});

/**
 * ⭐ #214. Image alignment, in BOTH stylesheets.
 *
 * ⛔ A class with no rule renders identically to no class at all, and every test
 * upstream still passes — three of #149's generated classes had no rules and 84
 * palette assertions stayed green. The node emits blogimage-align-left/center/right,
 * so all three have to exist in the file a reader loads AND in the canvas.
 *
 * ⚠️ Comments are stripped first. The prose in both files names every one of these
 * class names, and a substring match over the raw text would pass against a deleted
 * rule — the .katex-error lesson.
 */
describe('#214 an aligned image has rules in both stylesheets', () => {
  const postCss = readFileSync(POST_STYLESHEET_FILE, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const adminCss = ADMIN_CSS.replace(/\/\*[\s\S]*?\*\//g, '');

  /** The declarations of every rule whose selector ends with `suffix`. */
  function declarationsFor(css: string, suffix: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selectors = (match[1] ?? '').split(',').map((sel) => sel.trim());
      if (!selectors.some((sel) => sel.endsWith(suffix))) continue;
      for (const declaration of (match[2] ?? '').split(';')) {
        const [property, ...rest] = declaration.split(':');
        if (property && rest.length) out[property.trim()] = rest.join(':').trim();
      }
    }
    return out;
  }

  it.each(['left', 'center', 'right'])(
    'blogimage-align-%s is defined for the reader and for the canvas',
    (align) => {
      const suffix = `.blogimage-align-${align}`;
      const published = declarationsFor(postCss, suffix);
      const canvas = declarationsFor(adminCss, suffix);

      // ⭐ Non-empty FIRST. Two empty objects agree perfectly and measure nothing.
      expect(Object.keys(published), `post.css has no ${suffix} rule`).not.toEqual([]);
      expect(Object.keys(canvas), `ADMIN_CSS has no ${suffix} rule`).not.toEqual([]);

      // ⛔ And it must actually be a horizontal margin, which is what does the
      // aligning. A rule that set only a colour would satisfy "non-empty".
      expect(published['margin-left'], `${suffix} sets no margin-left for the reader`).toBeDefined();
      expect(published['margin-right']).toBeDefined();
      expect(canvas['margin-left'], `${suffix} sets no margin-left in the canvas`).toBeDefined();
      expect(canvas['margin-right']).toBeDefined();
    },
  );

  /** ⛔ Left and right must not be the same rule twice. */
  it('⛔ left and right are actually opposite, not copies', () => {
    const left = declarationsFor(postCss, '.blogimage-align-left');
    const right = declarationsFor(postCss, '.blogimage-align-right');
    expect(left['margin-left']).not.toBe(right['margin-left']);
    expect(left['margin-left']).toBe(right['margin-right']);
    expect(left['margin-right']).toBe(right['margin-left']);
  });

  /**
   * ⛔ The divergence #214 had to fix first. post.css capped an inline image on the
   * FIGURE and ADMIN_CSS capped it on the IMG — so an alignment margin on the figure
   * would have moved the image on the published page and done nothing in the canvas,
   * because the canvas figure was full width and had no spare room. Two stylesheets
   * capping different elements is the #141/#142 shape.
   */
  it('⛔ both stylesheets cap an inline image on the same element', () => {
    const publishedFigure = declarationsFor(postCss, '.blogimage-inline');
    const canvasFigure = declarationsFor(adminCss, '.blogimage-inline');

    expect(publishedFigure['max-width'], 'post.css does not cap the inline figure').toBeDefined();
    expect(canvasFigure['max-width'], 'ADMIN_CSS does not cap the inline figure').toBeDefined();
    expect(canvasFigure['max-width']).toBe(publishedFigure['max-width']);

    // ⛔ And NOT on the img any more, which is where the canvas used to put it.
    const canvasImg = declarationsFor(adminCss, '.blogimage-inline img');
    expect(canvasImg['max-width'], 'the canvas still caps the img, so alignment cannot move it').toBeUndefined();
  });

  /**
   * ⛔ ORDER MATTERS and it is not visible in either rule on its own. The wide
   * media query sets negative side margins to break out of the column; the
   * alignment rules set auto margins. Whichever comes LAST wins, and it has to be
   * the wide one — there is nothing to align about an image wider than the text.
   */
  it('⛔ the wide break-out still wins over an alignment margin', () => {
    const alignAt = postCss.indexOf('.blogimage-align-center');
    const wideBreakout = postCss.indexOf('-6rem');
    expect(alignAt, 'no alignment rule found at all').toBeGreaterThan(-1);
    expect(wideBreakout, 'no wide break-out margin found at all').toBeGreaterThan(-1);
    expect(alignAt).toBeLessThan(wideBreakout);
  });
});
