import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';

/**
 * ⭐ #149. A RULE THAT NOTHING LINKS IS A RULE THAT DOES NOTHING.
 *
 * ⛔ This test exists because deleting the <link> from the public layout left
 * all 84 palette assertions green. The generated stylesheet can be correct,
 * hashed, purged and served, and every colour on the blog still renders as
 * nothing — with no symptom anywhere, because the page is otherwise fine.
 *
 * ⚠️ So this renders the REAL layout against a REAL database and reads the
 * markup a reader would be served.
 */

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-layout-'));
  const path = join(dir, 'test.db');
  const sqlite = openDatabase(path);
  applyMigrations(sqlite);
  // ⚠️ A value in the table, so the palette is not empty - otherwise "the href
  // is there" would be true of a stylesheet with nothing in it.
  sqlite.prepare("INSERT INTO palette_values (kind, value) VALUES ('tc', '#a3b7c1')").run();
  sqlite.close();
  process.env.DATABASE_URL = path;
  process.env.GIT_SHA = 'abc1234';
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the public layout links both stylesheets', () => {
  it('⛔ the generated palette is linked, with the hash of its own bytes', async () => {
    const { default: PublicLayout } = await import('../src/app/(public)/layout');
    const { db } = await import('../src/db/client');
    const { paletteStylesheet } = await import('../src/db/queries/palette');

    const expected = paletteStylesheet(db());
    // ⛔ The control: there is something to serve, and its url is versioned.
    expect(expected.css).toContain('.tc-a3b7c1');
    expect(expected.href).toMatch(/^\/palette\.css\?v=[0-9a-f]{12}$/);

    const html = renderToStaticMarkup(PublicLayout({ children: null }));
    expect(html).toContain(`href="${expected.href}"`);
  });

  it('⛔ and post.css is still linked too, which is the other half', async () => {
    const { default: PublicLayout } = await import('../src/app/(public)/layout');
    const html = renderToStaticMarkup(PublicLayout({ children: null }));

    expect(html).toContain('/post.css?v=abc1234');
    // ⚠️ Two stylesheets, not one renamed. Counted, because "contains both
    // strings" would also be true of one link written twice.
    expect(html.match(/<link rel="stylesheet"/g) ?? []).toHaveLength(2);
  });
});

/**
 * ⭐ #216. The same reasoning, for the navigation. A nav that exists in a component
 * nothing renders is a nav nobody can use — and a visitor had none at all until now:
 * #81 and #82 built the ADMIN's navigation and search, and the public side was a flat
 * list of every published post and nothing else.
 *
 * ⚠️ It renders the REAL layout and reads the markup, for the reason above this file:
 * a rule nothing links does nothing.
 */
describe('the public layout gives a visitor somewhere to go (#216)', () => {
  it('⛔ renders a nav with home, search and the feed', async () => {
    const { default: PublicLayout } = await import('../src/app/(public)/layout');
    const html = renderToStaticMarkup(PublicLayout({ children: null }));

    // ⭐ The control: the layout rendered something at all. Every assertion below is
    // trivially true of an empty string.
    expect(html.length, 'the layout rendered nothing').toBeGreaterThan(50);

    expect(html).toContain('class="sitenav"');
    expect(html).toContain('href="/"');
    expect(html).toContain('href="/search"');
    expect(html).toContain('href="/rss.xml"');
  });

  /**
   * ⛔ NOTHING LINKS INTO /admin. Those paths answer 404 when logged out by design
   * (#139), so a link would be a dead end for every reader — and a signpost for anybody
   * probing. Guard 2 proves the routes refuse; this proves the site does not advertise
   * them.
   */
  it('⛔ and links nowhere a reader cannot go', async () => {
    const { default: PublicLayout } = await import('../src/app/(public)/layout');
    const html = renderToStaticMarkup(PublicLayout({ children: null }));

    const nav = html.slice(html.indexOf('class="sitenav"'));
    // ⭐ Paired with the control above, so "no admin link" is not true of no nav.
    expect(nav).toContain('href="/search"');
    expect(nav).not.toContain('/admin');
  });

  /** ⚠️ Labelled, because a page with two navs and no labels is a screen-reader maze. */
  it('the nav is labelled', async () => {
    const { default: PublicLayout } = await import('../src/app/(public)/layout');
    const html = renderToStaticMarkup(PublicLayout({ children: null }));
    expect(html).toMatch(/<nav[^>]*aria-label="Site"/);
  });
});
