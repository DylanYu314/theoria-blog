import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CGROUP_ROOT, containerMemory } from '../src/media/container-memory';

/**
 * ⭐ Issue #175. #111's memory check measured `process.memoryUsage().rss` — one
 * process — while the web server sat beside it sharing the same 384 MiB limit.
 * It reported 216 MB of headroom when the truth was about 152 MB: a 63 MB error
 * in the OPTIMISTIC direction, on the one number that issue was about.
 *
 * ⛔ Real files in a temp directory, not mocks. The bug was about reading the
 * wrong thing, so a test that stubs the reading would reproduce the mistake one
 * level up.
 */

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-cgroup-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const v2 = (current: string, max: string) => {
  writeFileSync(join(dir, 'memory.current'), current);
  writeFileSync(join(dir, 'memory.max'), max);
};

const v1 = (current: string, max: string) => {
  mkdirSync(join(dir, 'memory'), { recursive: true });
  writeFileSync(join(dir, 'memory', 'memory.usage_in_bytes'), current);
  writeFileSync(join(dir, 'memory', 'memory.limit_in_bytes'), max);
};

describe('reading what the OOM killer sees', () => {
  it('reads cgroup v2', () => {
    v2('243269632\n', '402653184\n');
    expect(containerMemory(dir)).toEqual({
      current: 243269632,
      limit: 402653184,
      source: 'cgroup-v2',
    });
  });

  it('falls back to cgroup v1', () => {
    v1('243269632\n', '402653184\n');
    expect(containerMemory(dir)).toEqual({
      current: 243269632,
      limit: 402653184,
      source: 'cgroup-v1',
    });
  });

  it('prefers v2 when both exist', () => {
    v2('111\n', '999\n');
    v1('222\n', '888\n');
    expect(containerMemory(dir)?.source).toBe('cgroup-v2');
    expect(containerMemory(dir)?.current).toBe(111);
  });

  /** ⭐ cgroup v2 writes the word `max` when there is no limit. */
  it("treats v2's 'max' as no limit, not as a number", () => {
    v2('100\n', 'max\n');
    const memory = containerMemory(dir);
    expect(memory?.current).toBe(100);
    expect(memory?.limit).toBeNull();
  });

  /**
   * ⚠️ cgroup v1 writes an enormous number instead of a word. Treating
   * 9223372036854771712 as a ceiling would report absurd headroom and pass every
   * check forever.
   */
  it('treats v1\'s enormous sentinel as no limit', () => {
    v1('100\n', '9223372036854771712\n');
    expect(containerMemory(dir)?.limit).toBeNull();
  });

  /**
   * ⛔ THE ONE THAT DISCRIMINATES. The sentinel above is larger than
   * Number.MAX_SAFE_INTEGER, so that test passes against ANY threshold — I found
   * that by raising the threshold to MAX_SAFE_INTEGER and watching it stay
   * green. This uses a value between the two: 2 TiB is a finite, safe integer,
   * and on a container that should have 384 MB it is still not a limit.
   */
  it('and treats an absurd-but-finite ceiling as no limit too', () => {
    v2('100\n', String(2 * 1024 ** 4));
    expect(containerMemory(dir)?.limit).toBeNull();
  });

  /** ⚠️ The other direction: a plausible ceiling IS kept. */
  it('but keeps a real one', () => {
    v2('100\n', String(384 * 1024 * 1024));
    expect(containerMemory(dir)?.limit).toBe(384 * 1024 * 1024);
  });

  /**
   * ⛔ THE CONTROL FOR THE NULL. "It returned null" is equally true of a reader
   * that has stopped working, so the empty case is asserted ALONGSIDE a reading
   * that works, from the same run.
   */
  it('returns null when there is no cgroup to read, while a real one still reads', () => {
    expect(containerMemory(join(dir, 'nothing-here'))).toBeNull();
    v2('123\n', '456\n');
    expect(containerMemory(dir)?.current).toBe(123);
  });

  it('returns null rather than a number it cannot parse', () => {
    v2('not-a-number\n', '456\n');
    expect(containerMemory(dir)).toBeNull();
  });

  /**
   * ⚠️ On this machine there is no container limit — the host's cgroup v2 root
   * carries no memory accounting files. That is the correct answer, and it is
   * why the CLI must refuse to give a verdict rather than invent one.
   */
  it('and reports nothing on a machine that is not a container', () => {
    expect(containerMemory(CGROUP_ROOT)).toBeNull();
  });
});
