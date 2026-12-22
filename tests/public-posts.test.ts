import { mkdtempSync, rmSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import { createClient, openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { savePost } from '../src/db/queries/publish';
import { getPublishedPost, listPublishedPosts } from '../src/db/queries/posts';
import { renderPost } from '../src/render/publish';
import type { Db } from '../src/db/client';

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;

const docFor = (title: string) => ({
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: `About ${title}` }] },
    { type: 'paragraph', content: [{ type: 'text', text: `The body of ${title}.` }] },
  ],
});

async function seed(slug: string, title: string, status: 'published' | 'draft', now = 1000) {
  const rendered = await renderPost(docFor(title));
  return savePost(db, {
    slug, locale: 'en', title, summary: `A summary of ${title}`,
    docJson: docFor(title), status, rendered, now,
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-public-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
});

afterEach(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// ⛔ The draft rule, both directions
// ---------------------------------------------------------------------------

describe('a single post', () => {
  it('⛔ returns a PUBLISHED post - the control', async () => {
    // Without this, a getPublishedPost() that returned null for everything
    // would satisfy every "drafts are invisible" assertion below and the site
    // would serve nothing at all.
    await seed('a-published-post', 'A published post', 'published');
    const post = getPublishedPost(db, 'a-published-post');

    expect(post).not.toBeNull();
    expect(post!.title).toBe('A published post');
    expect(post!.html).toContain('About A published post');
  });

  it('⛔ returns NULL for a draft, even by its exact slug', async () => {
    await seed('a-secret-draft', 'A secret draft', 'draft');
    expect(getPublishedPost(db, 'a-secret-draft')).toBeNull();
  });

  it('returns null for a slug that never existed', async () => {
    expect(getPublishedPost(db, 'never-written')).toBeNull();
  });

  it('⚠️ a draft and an unknown slug are indistinguishable from outside', async () => {
    // Both must be null, so the route produces the same 404 for each. A 403 for
    // the draft would confirm the slug exists - and tell a stranger the title of
    // something I have not published.
    await seed('a-secret-draft', 'A secret draft', 'draft');
    expect(getPublishedPost(db, 'a-secret-draft')).toBe(getPublishedPost(db, 'never-written'));
  });

  it('stops returning a post that is moved back to draft', async () => {
    const created = await seed('was-public', 'Was public', 'published');
    expect(getPublishedPost(db, 'was-public')).not.toBeNull();

    const rendered = await renderPost(docFor('Was public'));
    savePost(db, {
      id: created.id, slug: 'was-public', locale: 'en', title: 'Was public',
      docJson: docFor('Was public'), status: 'draft', rendered,
    });

    expect(getPublishedPost(db, 'was-public')).toBeNull();
  });

  it('does not return a post in a locale it has no translation for', async () => {
    await seed('english-only', 'English only', 'published');
    expect(getPublishedPost(db, 'english-only', 'zh')).toBeNull();
    expect(getPublishedPost(db, 'english-only', 'en')).not.toBeNull();
  });

  it('⭐ serves the STORED html, not a re-render', async () => {
    await seed('stored-html', 'Stored html', 'published');
    const stored = sqlite.prepare('SELECT html FROM post_translations').get() as { html: string };
    expect(getPublishedPost(db, 'stored-html')!.html).toBe(stored.html);
  });

  it('carries the toc, word count and reading time through', async () => {
    await seed('with-meta', 'With meta', 'published');
    const post = getPublishedPost(db, 'with-meta')!;
    expect(post.toc).toHaveLength(1);
    expect(post.toc[0]!.id).toBe('about-with-meta');
    expect(post.wordCount).toBeGreaterThan(0);
    expect(post.readingSeconds).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

describe('the post list', () => {
  it('is empty on a new site', () => {
    expect(listPublishedPosts(db)).toEqual([]);
  });

  it('⛔ lists published posts and EXCLUDES drafts', async () => {
    await seed('one', 'One', 'published', 1000);
    await seed('two', 'Two', 'published', 2000);
    await seed('hidden', 'Hidden', 'draft', 3000);

    const slugs = listPublishedPosts(db).map((p) => p.slug);
    expect(slugs).toContain('one');
    expect(slugs).toContain('two');
    // The draft is the newest, so if ordering were the only thing hiding it,
    // it would be first.
    expect(slugs).not.toContain('hidden');
  });

  it('puts the newest first', async () => {
    await seed('older', 'Older', 'published', 1000);
    await seed('newer', 'Newer', 'published', 5000);
    expect(listPublishedPosts(db).map((p) => p.slug)).toEqual(['newer', 'older']);
  });

  it('puts a pinned post above a newer unpinned one', async () => {
    await seed('pinned-old', 'Pinned old', 'published', 1000);
    await seed('newer', 'Newer', 'published', 5000);
    sqlite.prepare("UPDATE posts SET pinned = 1 WHERE slug = 'pinned-old'").run();
    expect(listPublishedPosts(db).map((p) => p.slug)).toEqual(['pinned-old', 'newer']);
  });

  it('does not list a post in a locale it has no translation for', async () => {
    await seed('english-only', 'English only', 'published');
    expect(listPublishedPosts(db, 'zh')).toEqual([]);
    expect(listPublishedPosts(db, 'en')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// ⛔ The three things ADR-0001 forbids, asserted over the source
// ---------------------------------------------------------------------------

/**
 * ⚠️ Comments are stripped before any of the scans below run.
 *
 * ⛔ Without this, the guards match their own documentation. Both of these are
 * real lines from this branch, and both made the scan "find" a violation:
 *
 *   // 1. generateStaticParams over posts - it is absent, and must stay absent
 *   // ⛔ Not to be confused with output: 'export', which ADR-0001 forbids
 *
 * A grep that reads the comment explaining the rule is not checking the rule.
 * Worse, it fails in the direction that looks like vigilance - so if I had
 * phrased those comments slightly differently it would have gone green and I
 * would have believed it.
 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function appFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) appFiles(path, out);
    else if (/\.tsx?$/.test(entry)) out.push(path);
  }
  return out;
}

describe('nothing is baked at build time', () => {
  const files = appFiles(join('src', 'app'));

  it('⛔ found route files to check - the control', () => {
    // A walk that stopped matching would make every assertion below trivially
    // true, and that is indistinguishable from an app with no routes.
    expect(files.length).toBeGreaterThanOrEqual(8);
    expect(files.some((f) => f.includes(join('posts', '[slug]')))).toBe(true);
  });

  it('⛔ the comment stripper actually strips - the control for both scans below', () => {
    expect(stripComments("// generateStaticParams\nconst a = 1;")).not.toContain('generateStaticParams');
    expect(stripComments("/* output: 'export' */\nconst a = 1;")).not.toContain('export');
    // And does not eat the code, which would make every scan below vacuous.
    expect(stripComments('// x\nconst a = 1;')).toContain('const a = 1;');
    expect(stripComments('const url = "https://example.com";')).toContain('https://example.com');
  });

  it('no route uses generateStaticParams', () => {
    // ⛔ It would enumerate posts at build time, where there is no database -
    // and on a machine that HAS one it would silently freeze the post list.
    const offenders = files.filter((f) => stripComments(readFileSync(f, 'utf8')).includes('generateStaticParams'));
    expect(offenders).toEqual([]);
  });

  it("next.config.ts does not use output: 'export'", () => {
    const config = stripComments(readFileSync('next.config.ts', 'utf8'));
    expect(config).not.toMatch(/output:\s*'export'/);
    // The control: it does set an output mode, so this is reading the right key.
    expect(config).toMatch(/output:\s*'standalone'/);
  });

  it('every public route declares itself dynamic', () => {
    const publicRoutes = files.filter((f) => f.includes('(public)') && f.endsWith('page.tsx'));
    expect(publicRoutes.length).toBeGreaterThanOrEqual(2);
    for (const file of publicRoutes) {
      expect(stripComments(readFileSync(file, 'utf8'))).toContain("export const dynamic = 'force-dynamic'");
    }
  });

  it('⚠️ no page reads the database at module top level', () => {
    // A top-level db() call runs during the build, which has no DATABASE_URL.
    // The CI build step catches this too; asserting it here says which file.
    for (const file of files) {
      const source = stripComments(readFileSync(file, 'utf8'));
      const beforeFirstFunction = source.split(/export (?:default )?(?:async )?function/)[0]!;
      expect(beforeFirstFunction, `${file} calls db() at module scope`).not.toMatch(/^\s*(?:const|let)\s+\w+\s*=\s*db\(\)/m);
    }
  });
});
