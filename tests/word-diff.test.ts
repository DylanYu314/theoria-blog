import { describe, expect, it } from 'vitest';
import { diffTokens, tokenize, wordDiff } from '../src/lib/word-diff';
import type { Part } from '../src/lib/word-diff';

/**
 * ⭐ #317. The word diff, held to a brute-force reference.
 *
 * Two properties make a diff right, and each is checked on 500 random pairs:
 *   1. it is an EDIT SCRIPT: same+removed rebuilds the old text, same+added the new one
 *   2. it is MINIMAL: the words it keeps equal the longest common subsequence, computed
 *      here by the obvious O(n·m) table — slow, and impossible to get subtly wrong
 */

function lcs(a: string[], b: string[]): number {
  const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) t[i]![j] = a[i - 1] === b[j - 1] ? t[i - 1]![j - 1]! + 1 : Math.max(t[i - 1]![j]!, t[i]![j - 1]!);
  return t[a.length]![b.length]!;
}

const join = (parts: Part[], keep: Part['kind'][]) => parts.filter((p) => keep.includes(p.kind)).map((p) => p.text).join('');

let seed = 42;
const rand = (n: number) => ((seed = (seed * 16807) % 2147483647) % n);
// One-character tokens, so the kept count can be read back off the text of the `same` parts.
const randomTokens = () => Array.from({ length: rand(12) }, () => 'abcd'[rand(4)]!);

describe('the diff', () => {
  it('⭐ 500 random pairs: a true edit script, and minimal', () => {
    for (let i = 0; i < 500; i++) {
      const a = randomTokens();
      const b = randomTokens();
      const parts = diffTokens(a, b);
      expect(join(parts, ['same', 'removed'])).toBe(a.join(''));
      expect(join(parts, ['same', 'added'])).toBe(b.join(''));
      const kept = parts.filter((p) => p.kind === 'same').reduce((n, p) => n + p.text.length, 0);
      expect(kept, `not minimal for ${JSON.stringify([a, b])}`).toBe(lcs(a, b));
    }
  });

  // ⛔ The control on the property test: a "diff" that removes everything and adds
  // everything IS a valid edit script — only the minimality check rejects it.
  it('the control: the trivial script fails minimality', () => {
    const a = tokenize('the cat sat');
    const b = tokenize('the dog sat');
    const trivial: Part[] = [{ kind: 'removed', text: a.join('') }, { kind: 'added', text: b.join('') }];
    expect(join(trivial, ['same', 'removed'])).toBe(a.join(''));
    expect(trivial.filter((p) => p.kind === 'same').length).not.toBe(lcs(a, b));
  });

  it('reads like prose', () => {
    expect(wordDiff('I wrote a blog engine.', 'I wrote a small blog engine today.')).toEqual([
      { kind: 'same', text: 'I wrote a ' },
      { kind: 'added', text: 'small ' },
      { kind: 'same', text: 'blog ' },
      { kind: 'removed', text: 'engine.' },
      { kind: 'added', text: 'engine today.' },
    ]);
    // ⛔ The case that found the old tokenizer: a word at the END of a line must still
    // match the same word in the middle of one.
    expect(wordDiff('the cat sat', 'the dog sat today')).toEqual([
      { kind: 'same', text: 'the ' },
      { kind: 'removed', text: 'cat' },
      { kind: 'added', text: 'dog' },
      { kind: 'same', text: ' sat' },
      { kind: 'added', text: ' today' },
    ]);
  });

  it.each([
    ['both empty', '', ''],
    ['all added', '', 'new words'],
    ['all removed', 'old words', ''],
    ['identical', 'same words', 'same words'],
  ])('%s', (_l, a, b) => {
    const parts = wordDiff(a, b);
    expect(join(parts, ['same', 'removed'])).toBe(a);
    expect(join(parts, ['same', 'added'])).toBe(b);
  });

  it('a long post is quick', () => {
    const words = Array.from({ length: 5000 }, (_, i) => `w${i} `);
    const edited = [...words.slice(0, 2500), 'inserted ', ...words.slice(2500, 4000), ...words.slice(4001)];
    const start = performance.now();
    const parts = diffTokens(words, edited);
    expect(performance.now() - start).toBeLessThan(500);
    expect(parts.filter((p) => p.kind !== 'same').map((p) => p.text)).toEqual(['inserted ', 'w4000 ']);
  });
});
