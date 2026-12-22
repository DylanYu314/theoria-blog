import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { surfacesFor } from '../src/publish/surfaces';
import { tagPath } from '../src/lib/taxonomy-slug';

/**
 * ⭐ #262. The url a publish purges must be the url the edge cached — the one the
 * links point at. surfacesFor() used the raw slug, links used the encoded one.
 */
const SITE = 'https://blog.yoursite.example';
const purged = (slug: string) => surfacesFor({ slug: 'p', locales: ['en'], tagSlugs: [slug] }, SITE);

describe('the purge url of a tag is the url a reader requests', () => {
  it.each([
    ['数学', '/tags/%E6%95%B0%E5%AD%A6'],
    ['c++', '/tags/c%2B%2B'],
    ['c-sharp', '/tags/c-sharp'],
  ])('%s is purged as %s', (slug, path) => {
    expect(tagPath(slug)).toBe(path);
    expect(purged(slug)).toContain(`${SITE}${path}`);
  });

  /** ⛔ The control: encoding must not change an ordinary slug. */
  it('an ASCII slug is purged unchanged', () => {
    expect(purged('sqlite')).toContain(`${SITE}/tags/sqlite`);
  });

  /** ⛔ And the raw form must NOT be what is purged any more. */
  it('the raw unicode form is not in the list', () => {
    expect(purged('数学')).not.toContain(`${SITE}/tags/数学`);
  });

  /**
   * ⭐ Every place that builds a tag url goes through tagPath, so they cannot
   * drift. Read structurally — comments stripped, the call matched.
   */
  it.each([
    'src/app/(public)/views/post.tsx',
    'src/app/(public)/views/tags.tsx',
    'src/publish/surfaces.ts',
  ])('%s builds tag urls with tagPath, and never by hand', (file) => {
    const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|\{\/\*[\s\S]*?\*\/\}|\/\/.*$/gm, '');
    expect(code).toMatch(/tagPath\(/);
    expect(code).not.toMatch(/[`'"]\/tags\//);
  });
});
