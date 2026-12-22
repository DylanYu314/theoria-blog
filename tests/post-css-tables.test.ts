// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderPost } from '../src/render/publish';
import { POST_STYLESHEET_FILE } from '../src/render/stylesheet';

/**
 * ⭐ #301. A table with a few columns shrank to its content and sat against the left
 * edge: `display: block` on the <table> (there so a wide table scrolls on a phone) made
 * width:100% size the BOX, and the real table inside shrank. Measured in Chromium on a
 * published post: the box 640px, its rows 126px.
 *
 * ⚠️ WHAT THIS FILE CANNOT DO. jsdom does no layout, so no test here measures a width —
 * that was done in a browser under `next start` (see the PR). What it holds is the two
 * things the measurement depended on: the rule is there in the shape that was measured,
 * and its selector matches what the REAL pipeline publishes, not markup I typed.
 */

const CSS = readFileSync(POST_STYLESHEET_FILE, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function declarationsOf(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return CSS.match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
}

const cell = (type: 'tableHeader' | 'tableCell', text: string) => ({
  type,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

const TABLE_DOC = {
  type: 'doc',
  content: [
    {
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('tableHeader', 'a'), cell('tableHeader', 'b'), cell('tableHeader', 'c')] },
        { type: 'tableRow', content: [cell('tableCell', '1'), cell('tableCell', '2'), cell('tableCell', '3')] },
        { type: 'tableRow', content: [cell('tableCell', '4'), cell('tableCell', '5'), cell('tableCell', '6')] },
      ],
    },
  ],
};

describe('⛔ #301 a table fills the post, and a wide one still scrolls', () => {
  it('the tbody is the table, at full width', () => {
    const rule = declarationsOf('article.post table > tbody');
    expect(rule, 'no article.post table > tbody rule at all').not.toBe('');
    expect(rule).toMatch(/display:\s*table\s*;/);
    expect(rule).toMatch(/width:\s*100%/);
  });

  // ⛔ The other direction: the fix must not have been bought by giving up the scroll.
  it('the <table> itself is still the scrolling box', () => {
    const rule = declarationsOf('article.post table');
    expect(rule, 'no article.post table rule at all').not.toBe('');
    expect(rule).toMatch(/display:\s*block/);
    expect(rule).toMatch(/overflow-x:\s*auto/);
  });

  /**
   * ⭐ Assert on the LAST stage. The selector is `table > tbody`, so every row the
   * pipeline publishes must sit in a tbody that is a direct child of the table — a thead,
   * or rows straight under the table, would be outside the rule and squeeze again.
   */
  it('every row the real pipeline publishes is inside table > tbody', async () => {
    const { html } = await renderPost(TABLE_DOC);
    const article = document.createElement('article');
    article.className = 'post';
    article.innerHTML = html;
    const table = article.querySelector('table');
    expect(table, 'the pipeline published no table - the fixture measured nothing').not.toBeNull();

    const rows = table!.querySelectorAll('tr').length;
    expect(rows, 'the control: the table has its three rows').toBe(3);
    expect(table!.querySelectorAll(':scope > tbody > tr').length).toBe(rows);
    expect(table!.querySelector('thead')).toBeNull();
  });
});
