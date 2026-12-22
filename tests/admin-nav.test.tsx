import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { NAV_ITEMS, currentSection } from '../src/admin/nav';

/**
 * ⭐ Issue #81. Every admin page had a mechanism and no way in: no <nav>
 * anywhere, and not one page linking back to /admin.
 *
 * ⛔ The assertions below are on RENDERED MARKUP, not on the component source.
 * "The file contains aria-current" is not "exactly one tab is marked".
 */

let pathname = '/admin/posts';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
// ⚠️ An async factory, so react is imported rather than required: vi.mock is
// hoisted above the imports, so a top-level binding is not available in here.
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return {
    default: ({ href, children, ...rest }: Record<string, unknown> & { href: string }) =>
      createElement('a', { href, ...rest }, children as never),
  };
});

const { AdminNav } = await import('../src/admin/AdminNav');

const render = (at: string) => {
  pathname = at;
  return renderToStaticMarkup(<AdminNav />);
};

/**
 * ⚠️ Deliberately order-independent. My first version required
 * aria-current="page" to appear BEFORE href, which is how Next's renderer emits
 * it - so it matched nothing here and every "exactly one tab" assertion came
 * back an empty array, i.e. passed for the wrong reason in the other direction.
 */
const markedHrefs = (html: string) =>
  [...html.matchAll(/<a\b[^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => tag.includes('aria-current="page"'))
    .map((tag) => /href="([^"]+)"/.exec(tag)?.[1] ?? '(no href)');

describe('the nav renders at all', () => {
  /**
   * ⛔ THE CONTROL FOR EVERY TEST BELOW. "Exactly one tab is marked" is
   * trivially satisfiable by rendering nothing, and so is "Posts is not
   * marked". If this fails, nothing else here has measured anything.
   */
  it('renders a labelled nav containing every item', () => {
    const html = render('/admin/posts');
    expect(html).toContain('aria-label="Admin"');
    for (const item of NAV_ITEMS) {
      expect(html, `missing nav item: ${item.label}`).toContain(`href="${item.href}"`);
    }
    expect(NAV_ITEMS.length).toBeGreaterThan(0);
  });
});

describe('which tab is marked current', () => {
  it('marks Posts on the list', () => {
    expect(markedHrefs(render('/admin/posts'))).toEqual(['/admin/posts']);
  });

  /**
   * ⚠️ THE PREFIX TRAP. /admin/posts/new also starts with /admin/posts, so a
   * `startsWith` would mark BOTH tabs. Asserting the exact array rather than
   * "contains Write" is what catches that.
   */
  it('marks Write - and ONLY Write - on the new-post page', () => {
    expect(markedHrefs(render('/admin/posts/new'))).toEqual(['/admin/posts/new']);
  });

  it('marks Posts while editing, because that is where I came from', () => {
    expect(markedHrefs(render('/admin/posts/01ABCDEF/edit'))).toEqual(['/admin/posts']);
  });

  it('marks Security on the security page', () => {
    expect(markedHrefs(render('/admin/security'))).toEqual(['/admin/security']);
  });

  /** ⭐ #218. A folder being edited counts as Folders, the way an edited post counts as Posts. */
  it('marks Folders on the list and on one folder, and nothing else', () => {
    expect(markedHrefs(render('/admin/folders'))).toEqual(['/admin/folders']);
    expect(markedHrefs(render('/admin/folders/01ABCDEF'))).toEqual(['/admin/folders']);
  });

  /** ⭐ #287. */
  it('marks Stats on the stats page, and nothing else', () => {
    expect(markedHrefs(render('/admin/stats'))).toEqual(['/admin/stats']);
  });

  /** ⭐ #291. */
  it('marks Analytics on the analytics page, and nothing else', () => {
    expect(markedHrefs(render('/admin/analytics'))).toEqual(['/admin/analytics']);
  });

  it('⛔ marks nothing on /admin itself', () => {
    // Marking a tab current on a page that is not that tab is worse than none.
    expect(markedHrefs(render('/admin'))).toEqual([]);
  });

  it('never marks more than one tab, on any path it can be shown at', () => {
    for (const path of [
      '/admin',
      '/admin/posts',
      '/admin/posts/',
      '/admin/posts/new',
      '/admin/posts/01ABCDEF/edit',
      '/admin/security',
    ]) {
      expect(markedHrefs(render(path)).length, `two tabs marked at ${path}`).toBeLessThanOrEqual(1);
    }
  });
});

describe('currentSection, as a function', () => {
  it('agrees with the rendered markup', () => {
    expect(currentSection('/admin/posts')).toBe('posts');
    expect(currentSection('/admin/posts/new')).toBe('write');
    expect(currentSection('/admin/security')).toBe('security');
    expect(currentSection('/admin')).toBeNull();
  });

  it('tolerates a trailing slash without changing the answer', () => {
    expect(currentSection('/admin/posts/')).toBe('posts');
  });

  it('⛔ does not claim a section for a path it does not know', () => {
    // The control: a function returning 'posts' for everything would pass most
    // of the assertions above.
    // ⚠️ This was /admin/analytics until #291 made it a real page.
    expect(currentSection('/admin/nowhere')).toBeNull();
    expect(currentSection('/admin/sign-in')).toBeNull();
    expect(currentSection('/')).toBeNull();
  });
});

/**
 * ⛔ THE LEAK CONTROL.
 *
 * `admin/layout.tsx` also wraps the 404 rendered for a well-formed but INVALID
 * cookie - measured at 22,260 bytes of real page, and that cookie is exactly
 * what guard 2 probes with. A nav there would hand an unauthenticated prober
 * the name of every admin route.
 *
 * So the nav may be imported ONLY from inside the (signed-in) group.
 */
describe('the nav is only ever rendered behind requireAdmin', () => {
  const sourcesUnder = (dir: string): string[] => {
    const out: string[] = [];
    const walk = (d: string) => {
      for (const entry of readdirSync(d)) {
        const p = join(d, entry);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(entry)) out.push(p.split(sep).join('/'));
      }
    };
    walk(dir);
    return out;
  };

  const SIGNED_IN_LAYOUT = 'src/app/(admin)/admin/(signed-in)/layout.tsx';

  /** An import of the component, not a mention of its name in prose. */
  const IMPORTS_ADMIN_NAV = /from\s+['"][^'"]*AdminNav['"]/;

  it('the signed-in layout renders it, and checks the session first', () => {
    const source = readFileSync(SIGNED_IN_LAYOUT, 'utf8');
    expect(source).toContain('AdminNav');
    expect(source).toContain('requireAdmin');
  });

  it('⛔ the outer admin layout does NOT import it', () => {
    /**
     * ⚠️ Matches an IMPORT, not the word. The first version used toContain
     * and failed on the CSS comment in that file which says "See AdminNav.tsx"
     * - the test was matching the wrong occurrence of the right word, which is
     * the second question I ask of a break that did not fail.
     */
    const source = readFileSync('src/app/(admin)/admin/layout.tsx', 'utf8');
    expect(
      IMPORTS_ADMIN_NAV.test(source),
      'the nav is imported by the layout that also wraps the invalid-cookie 404',
    ).toBe(false);
  });

  it('⛔ nothing outside the signed-in group imports it', () => {
    const importers = sourcesUnder('src/app').filter((file) =>
      IMPORTS_ADMIN_NAV.test(readFileSync(file, 'utf8')),
    );

    // The control: the scan must find the one legitimate importer, or it is
    // matching nothing and the assertion below is vacuous.
    expect(importers, 'the scan found no importer at all').toContain(SIGNED_IN_LAYOUT);
    expect(importers).toEqual([SIGNED_IN_LAYOUT]);
  });
});
