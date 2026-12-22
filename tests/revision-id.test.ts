import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ulid } from 'ulid';
import { revisionId } from '../src/db/revision-id';

/** ⛔ #348. Which revision came later is asked by id, so it must be true inside a millisecond too. */
describe('revision ids', () => {
  const inOrder = (ids: string[]) => ids.every((id, i) => i === 0 || id > ids[i - 1]!);

  it('each is after the one before, however fast', () => {
    expect(inOrder(Array.from({ length: 2000 }, () => revisionId()))).toBe(true);
    // ⚠️ The control: a plain one is not, or this measured nothing.
    expect(inOrder(Array.from({ length: 2000 }, () => ulid()))).toBe(false);
  });

  it('and every revision is given one', () => {
    const files = (readdirSync('src', { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(join('src', f), 'utf8'));
    const ids = files.flatMap((code) => [...code.matchAll(/insert\(postRevisions\)\s*\.values\(\{\s*id: (\w+)\(\)/g)].map((m) => m[1]));
    expect(ids).toEqual(['revisionId', 'revisionId', 'revisionId', 'revisionId']);
  });
});
