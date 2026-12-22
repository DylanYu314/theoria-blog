import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ⛔ NOTHING THE BROWSER LOADS MAY REACH A NATIVE NODE MODULE.
 *
 * #112 shipped a `blogImage` node that imported its widths from
 * `@/media/variants` — which imports **sharp**. `extensions.ts` imports the
 * node, the client editor imports that, and sharp is a native module with a
 * `.node` binary. `next build` failed on `detect-libc` needing `node:fs`.
 *
 * ⚠️ `tsc`, `lint` and all 1,094 tests passed. Only `next build` sees the
 * client/server boundary, and I had stopped running it locally — CI caught it.
 * This exists so the next one fails in seconds rather than in CI.
 */

const SERVER_ONLY = [
  'sharp',
  'better-sqlite3',
  'aws4fetch',
  '@node-rs/argon2',
  'isomorphic-dompurify',
  /**
   * ⚠️ #149. A node BUILTIN, not a package, and the third time this boundary has
   * been crossed. The toolbar reads the font-size bounds from `render/palette`
   * so it cannot offer a size publish rejects — which is only safe because the
   * hashing lives in `render/palette-url`, where the browser never follows.
   */
  'node:crypto',
];

/** Every local module an entry point can reach, followed through the graph. */
function reachableFrom(entry: string): { files: string[]; packages: Set<string> } {
  const seen = new Set<string>();
  const packages = new Set<string>();
  const queue = [resolve(entry)];

  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);

    const source = readFileSync(file, 'utf8');
    // ⚠️ Static imports AND re-exports. A re-export pulls the module in just as
    // surely, and missing them is how a graph walk quietly under-reports.
    for (const match of source.matchAll(/(?:^|\n)\s*(?:import|export)[^;]*?from\s+['"]([^'"]+)['"]/g)) {
      const specifier = match[1]!;

      if (specifier.startsWith('.') || specifier.startsWith('@/')) {
        const base = specifier.startsWith('@/')
          ? resolve('src', specifier.slice(2))
          : resolve(dirname(file), specifier);
        const candidate = ['.ts', '.tsx', '/index.ts', '/index.tsx']
          .map((extension) => `${base}${extension}`)
          .find((path) => existsSync(path));
        if (candidate) queue.push(candidate);
        continue;
      }

      // ⚠️ Scoped packages keep both segments; everything else keeps the first.
      const parts = specifier.split('/');
      packages.add(specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!);
    }
  }

  return { files: [...seen], packages };
}

describe('the client editor cannot reach a native module', () => {
  const editor = reachableFrom(join('src', 'editor', 'Editor.tsx'));

  it('⛔ the control - the walk actually found the graph', () => {
    // A walk that resolved nothing would make every assertion below trivially
    // true, which is indistinguishable from a clean boundary.
    expect(editor.files.length, 'the import walk found almost nothing').toBeGreaterThan(8);
    expect(editor.packages, 'it did not even find tiptap').toContain('@tiptap/core');
  });

  it.each(SERVER_ONLY)('does not reach %s', (packageName) => {
    expect(
      editor.packages.has(packageName),
      `${packageName} is reachable from the editor — it will be pulled into the browser bundle`,
    ).toBe(false);
  });

  /**
   * ⭐ And the other direction, so "nothing reaches sharp" is not simply true of
   * a walk that cannot see any package at all: the SERVER's image pipeline must
   * reach sharp, and does.
   */
  it('while the server image pipeline does reach sharp', () => {
    const server = reachableFrom(join('src', 'media', 'variants.ts'));
    expect(server.packages).toContain('sharp');
  });

  /**
   * ⚠️ The shared schema is the specific danger: it is imported by BOTH the
   * client editor and the server renderer, so anything it pulls in goes to the
   * browser whether the browser needs it or not.
   */
  it('and the shared schema is clean too', () => {
    const schema = reachableFrom(join('src', 'editor', 'extensions.ts'));
    for (const packageName of SERVER_ONLY) {
      expect(schema.packages.has(packageName), `extensions.ts reaches ${packageName}`).toBe(false);
    }
  });
});
