import { readFileSync } from 'node:fs';

/**
 * What the OOM killer actually sees. Issue #175.
 *
 * ⛔ NOT `process.memoryUsage().rss`. That is one process, and a container's
 * limit is shared by every process in it. #111's check ran under `docker exec`,
 * which starts a SECOND node process — so it measured itself at 168 MB while the
 * web server sat at 63 MB beside it, and reported 216 MB of headroom when the
 * truth was about 152 MB.
 *
 * ⚠️ A 63 MB error in the optimistic direction, on the one number that issue was
 * about, and it would have grown quietly worse as the server's footprint grew.
 */

/**
 * ⚠️ The root is a parameter so a test can point it at real files and exercise
 * BOTH directions. Without that the only testable outcome here is `null`, and
 * "it returned null" is the emptiest control there is — it is equally true of a
 * reader that has stopped working.
 *
 * ⭐ In a container the cgroup is namespaced, so the container's own accounting
 * IS at the root of this path. On a host it is not, which is why my laptop
 * correctly reads nothing.
 */
export const CGROUP_ROOT = '/sys/fs/cgroup';

const v2Current = (root: string) => `${root}/memory.current`;
const v2Max = (root: string) => `${root}/memory.max`;
const v1Current = (root: string) => `${root}/memory/memory.usage_in_bytes`;
const v1Max = (root: string) => `${root}/memory/memory.limit_in_bytes`;

/**
 * ⚠️ cgroup v1 reports "no limit" as a number so large it is meaningless
 * (commonly 2^63-1 rounded to the page size). Anything at or above this is not a
 * limit, it is the absence of one.
 *
 * ⛔ 1 TiB, and the exact threshold IS load-bearing — but my first test could not
 * show it. It used the v1 sentinel, which is larger than Number.MAX_SAFE_INTEGER,
 * so it passed against any threshold I chose. The test that discriminates uses a
 * value BETWEEN the two: a "2 TiB limit" on a container that should have 384 MB
 * is not a limit either, and only this threshold treats it as such.
 */
const NO_LIMIT_ABOVE = 1024 ** 4; // 1 TiB

function readNumber(path: string): number | null {
  try {
    const raw = readFileSync(path, 'utf8').trim();
    // ⚠️ Belt and braces, NOT the mechanism. `Number('max')` is NaN and the
    // isFinite check below already rejects it — I removed this line to watch a
    // test fail and nothing did. It stays because naming the sentinel is worth
    // a line, but no test can distinguish it and none claims to.
    if (raw === 'max') return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export interface ContainerMemory {
  /** Bytes currently charged to the cgroup — every process in the container. */
  current: number;
  /** The ceiling, read from the cgroup, or null when there is not one. */
  limit: number | null;
  source: 'cgroup-v2' | 'cgroup-v1';
}

/**
 * ⛔ Returns null rather than falling back to RSS.
 *
 * A number that looks the same and means something different is worse than no
 * number — that is the entire bug this file exists because of. The caller must
 * decide what to do without a reading; it must not be handed a plausible one.
 */
export function containerMemory(root: string = CGROUP_ROOT): ContainerMemory | null {
  const v2 = readNumber(v2Current(root));
  if (v2 !== null) {
    const max = readNumber(v2Max(root));
    return {
      current: v2,
      limit: max !== null && max < NO_LIMIT_ABOVE ? max : null,
      source: 'cgroup-v2',
    };
  }

  const v1 = readNumber(v1Current(root));
  if (v1 !== null) {
    const max = readNumber(v1Max(root));
    return {
      current: v1,
      limit: max !== null && max < NO_LIMIT_ABOVE ? max : null,
      source: 'cgroup-v1',
    };
  }

  return null;
}
