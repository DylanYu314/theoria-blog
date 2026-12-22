/**
 * ⭐ #317. What changed between two versions of a post, word by word.
 *
 * Myers' O(ND) algorithm — the one `git diff` is built on — over WORDS, because "what
 * changed" in prose is a word question: a line diff of a paragraph says only that the
 * whole paragraph changed.
 *
 * ⚠️ Hand-written rather than a dependency: sixty lines, no supply chain, and it is held
 * to a brute-force LCS on hundreds of random inputs in the test, which is a stronger
 * control than trusting a package I did not read.
 */

export type Part = { kind: 'same' | 'added' | 'removed'; text: string };

/**
 * Words and the whitespace between them as SEPARATE tokens, so joining gives the text back.
 *
 * ⚠️ My first version kept each word with its trailing space, and then `sat` at the end of
 * a line never matched `sat ` in the middle of one: "the cat sat" → "the dog sat today"
 * came out as all of "cat sat" removed. Found by the history page's rendered test.
 */
export function tokenize(text: string): string[] {
  return text.match(/\S+|\s+/g) ?? [];
}

/** The edit script from `a` to `b`, as runs of same / removed / added tokens. */
export function diffTokens(a: string[], b: string[]): Part[] {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max;
  let v = new Array<number>(2 * max + 2).fill(0);
  const trace: number[][] = [];

  outer: for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!) ? v[offset + k + 1]! : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        trace.push(v.slice());
        break outer;
      }
    }
  }

  // Walk the trace backwards to recover the path.
  const steps: Array<{ kind: Part['kind']; token: string }> = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 2; d >= 0 && (x > 0 || y > 0); d--) {
    v = trace[d]!;
    const k = x - y;
    const prevK = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!) ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : v[offset + prevK]!;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      steps.push({ kind: 'same', token: a[--x]! });
      y--;
    }
    if (d === 0) break;
    if (x === prevX) steps.push({ kind: 'added', token: b[--y]! });
    else steps.push({ kind: 'removed', token: a[--x]! });
  }
  while (x > 0 && y > 0) {
    steps.push({ kind: 'same', token: a[--x]! });
    y--;
  }
  steps.reverse();

  const parts: Part[] = [];
  for (const step of steps) {
    const last = parts.at(-1);
    if (last && last.kind === step.kind) last.text += step.token;
    else parts.push({ kind: step.kind, text: step.token });
  }
  return parts;
}

export function wordDiff(before: string, after: string): Part[] {
  return diffTokens(tokenize(before), tokenize(after));
}
