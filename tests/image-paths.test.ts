import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { IMAGE_PATHS_IGNORE, lastImageCommitArgs } from '../src/lib/image-paths';

/**
 * ⛔ Two things this file exists to stop, both of which already happened.
 *
 * 1. The denylist lives in THREE places - ci.yml, image.yml and the code that
 *    derives the expected commit. Actions cannot read paths-ignore from a file,
 *    so they cannot be merged. They can only be asserted equal.
 *
 * 2. `droplet-drift` compared the droplet against main's TIP. A docs-only push
 *    builds no image on purpose, so main moved, the droplet correctly did not,
 *    and a false drift issue opened every morning. Issue #79.
 */

const parseIgnore = (file: string) => {
  const doc = parse(readFileSync(`.github/workflows/${file}`, 'utf8')) as {
    on: { push?: { 'paths-ignore'?: string[] }; pull_request?: { 'paths-ignore'?: string[] } };
  };
  return doc.on;
};

describe('the denylist is the same in every place that has a copy', () => {
  it('⛔ the control - the parse actually found a list to compare', () => {
    // An empty array equals an empty array. Without this, a renamed key or a
    // YAML shape I guessed wrong would make every assertion below vacuously
    // true, which is indistinguishable from three files that agree.
    expect(IMAGE_PATHS_IGNORE.length).toBeGreaterThan(0);
    expect(parseIgnore('ci.yml').push?.['paths-ignore']?.length).toBeGreaterThan(0);
    expect(parseIgnore('ci.yml').pull_request?.['paths-ignore']?.length).toBeGreaterThan(0);
    expect(parseIgnore('image.yml').push?.['paths-ignore']?.length).toBeGreaterThan(0);
  });

  it('image.yml agrees with the code that derives the expected commit', () => {
    expect(parseIgnore('image.yml').push?.['paths-ignore']).toEqual([...IMAGE_PATHS_IGNORE]);
  });

  it('ci.yml agrees too, on push and on pull_request', () => {
    // ⚠️ pull_request uses a YAML alias of the push list. Asserting it
    // separately means the alias breaking is a red test, not a silent divergence.
    expect(parseIgnore('ci.yml').push?.['paths-ignore']).toEqual([...IMAGE_PATHS_IGNORE]);
    expect(parseIgnore('ci.yml').pull_request?.['paths-ignore']).toEqual([...IMAGE_PATHS_IGNORE]);
  });
});

/** A throwaway repo, so these tests do not rot as real history moves on. */
function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'theoria-paths-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  return dir;
}

/** Commits one file and returns the full SHA. */
function commit(dir: string, path: string, message: string): string {
  const full = join(dir, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, `${message}\n`);
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['commit', '-q', '-m', message], { cwd: dir, stdio: 'pipe' });
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
}

/** Exactly what cli-image-commit runs. */
function lastImageCommit(dir: string): string {
  return execFileSync('git', lastImageCommitArgs(), { cwd: dir, encoding: 'utf8' }).trim();
}

describe('the newest image-producing commit', () => {
  it('⭐ skips a docs-only commit made after the code', () => {
    // This is issue #79 in miniature: the exact shape that opened a false
    // drift issue every morning.
    const dir = repo();
    const code = commit(dir, 'src/app/page.tsx', 'code');
    commit(dir, 'docs/notes.md', 'docs only');
    expect(lastImageCommit(dir)).toBe(code);
  });

  it('⛔ the control - it does NOT just always return the older commit', () => {
    // Without this, a matcher that excluded everything would pass the test
    // above for entirely the wrong reason.
    const dir = repo();
    commit(dir, 'src/app/page.tsx', 'first');
    commit(dir, 'docs/notes.md', 'docs only');
    const newer = commit(dir, 'src/lib/thing.ts', 'more code');
    expect(lastImageCommit(dir)).toBe(newer);
  });

  it('excludes a root-level .md, not only one inside docs/', () => {
    // ⚠️ The subtle one. A leading `**/` has to match at the TOP level too, or
    // a README-only commit would look like a code change.
    const dir = repo();
    const code = commit(dir, 'src/app/page.tsx', 'code');
    commit(dir, 'README.md', 'root markdown');
    expect(lastImageCommit(dir)).toBe(code);
  });

  it('excludes LICENSE and .gitignore', () => {
    const dir = repo();
    const code = commit(dir, 'src/app/page.tsx', 'code');
    commit(dir, 'LICENSE', 'a licence');
    commit(dir, '.gitignore', 'ignore me');
    expect(lastImageCommit(dir)).toBe(code);
  });

  it('⛔ does NOT exclude the privacy policy page', () => {
    /**
     * ⛔ Never add the privacy
     * page to this denylist, because guard 3 would go blind in exactly the
     * direction it exists to cover. Asserted on the RESULT - a commit touching
     * it must still build an image - rather than on the list's text.
     */
    const dir = repo();
    commit(dir, 'src/app/page.tsx', 'code');
    const privacy = commit(dir, 'src/app/privacy/page.tsx', 'the privacy policy');
    expect(lastImageCommit(dir)).toBe(privacy);
  });

  it('answers nothing when every commit was docs-only, so the CLI can refuse', () => {
    // ⛔ Empty is also what a shallow clone looks like. cli-image-commit exits 2
    // rather than letting either become a confident wrong answer.
    const dir = repo();
    commit(dir, 'docs/a.md', 'docs');
    commit(dir, 'docs/b.md', 'more docs');
    expect(lastImageCommit(dir)).toBe('');
  });
});
