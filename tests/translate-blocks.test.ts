import { describe, expect, it } from 'vitest';
import { beside, changedBlocks, kindOf, matches, sameDoc } from '../src/translate/blocks';
import type { JsonNode } from '../src/translate/tagged';

const p = (text: string): JsonNode => ({ type: 'paragraph', ...(text && { content: [{ type: 'text', text }] }) });
const h = (text: string, level = 2): JsonNode => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] });
const doc = (...content: JsonNode[]): JsonNode => ({ type: 'doc', content });

/** ⭐ #347. The fixtures are read off by eye, so the answers are written out. */
describe('which block stands beside which', () => {
  it('⭐ a split paragraph shifts nothing past the next heading', () => {
    const english = ['p', 'p', 'h', 'p', 'code', 'p'];
    const chinese = ['p', 'p', 'p', 'h', 'p', 'code', 'p'];
    expect(beside(chinese, english)).toEqual([0, 1, 1, 2, 3, 4, 5]);
  });
  it('and two joined into one, the other way', () => {
    expect(beside(['p', 'h', 'p'], ['p', 'p', 'h', 'p'])).toEqual([0, 2, 3]);
  });
  it('nothing in common, and nothing at all', () => {
    expect(beside(['a', 'b'], ['c'])).toEqual([0, 0]);
    expect(matches([], ['a'])).toEqual([]);
    expect(matches(['a'], [])).toEqual([-1]);
  });
  it('⚠️ one too long for the table is matched by position, not refused', () => {
    const long = new Array(2100).fill('p');
    expect(beside(long, long.slice(0, 2000)).slice(1998, 2002)).toEqual([1998, 1999, 1999, 1999]);
  });
  it('headings of different levels are different kinds', () => {
    expect(kindOf(h('x', 2))).not.toBe(kindOf(h('x', 3)));
  });
});

describe('what changed in the English', () => {
  const was = doc(h('One'), p('a'), p('b'), p('c'));
  it.each<[string, JsonNode, { changed: number[]; removed: number }]>([
    ['nothing', doc(h('One'), p('a'), p('b'), p('c')), { changed: [], removed: 0 }],
    ['one edited', doc(h('One'), p('a'), p('B!'), p('c')), { changed: [2], removed: 0 }],
    ['one added in the middle', doc(h('One'), p('new'), p('a'), p('b'), p('c')), { changed: [1], removed: 0 }],
    ['one removed', doc(h('One'), p('a'), p('c')), { changed: [], removed: 1 }],
  ])('%s', (_, now, expected) => {
    expect(changedBlocks(was, now)).toEqual(expected);
  });
});

it('⛔ one change in a post too long for the table is still found', () => {
  const lines = Array.from({ length: 2100 }, (_, i) => p(`line ${i}`));
  const now = [...lines];
  now[0] = p('CHANGED');
  now[2099] = p('AND THIS');
  expect(changedBlocks(doc(...lines), doc(...now))).toEqual({ changed: [0, 2099], removed: 0 });
});

describe('the same document', () => {
  it('⚠️ is still the same with the empty last line the editor adds, or its attrs spelled out', () => {
    expect(sameDoc(doc(p('a')), doc(p('a'), p('')))).toBe(true);
    expect(sameDoc(doc(p('a')), doc({ ...p('a'), attrs: { textAlign: null } }))).toBe(true);
  });
  it('and is not with one letter, one mark or an empty line in the middle', () => {
    expect(sameDoc(doc(p('a')), doc(p('b')))).toBe(false);
    expect(sameDoc(doc(p('a')), doc({ type: 'paragraph', content: [{ type: 'text', text: 'a', marks: [{ type: 'bold' }] }] }))).toBe(false);
    expect(sameDoc(doc(p('a'), p('b')), doc(p('a'), p(''), p('b')))).toBe(false);
  });
});
