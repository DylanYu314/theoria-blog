import { describe, expect, it } from 'vitest';
import { splitTagInput, taxonomyName, taxonomySlug } from '../src/lib/taxonomy-slug';
import { parseTags } from '../src/publish/perform';
import { MAX_TAGS_PER_POST } from '../src/lib/taxonomy-slug';

/** ⭐ ADR-0004 D1 — one slug rule for tags, categories and folders. */
describe('taxonomySlug', () => {
  it.each([
    ['Maths', 'maths'],
    ['maths', 'maths'],
    ['MATHS', 'maths'],
    ['Machine Learning', 'machine-learning'],
    ['  machine   learning  ', 'machine-learning'],
    ['machine-learning', 'machine-learning'],
    ['Rust/WASM', 'rust-wasm'],
    ['数学', '数学'],
    ['机器 学习', '机器-学习'],
    ['Ｍａｔｈｓ', 'maths'], // full-width, NFKC
    ['C++', 'c++'],
    ['C#', 'c-sharp'],
    ['C', 'c'],
    ['.NET', 'net'],
    ['Café', 'café'],
  ])('%j → %j', (name, slug) => {
    expect(taxonomySlug(name)).toBe(slug);
  });

  /**
   * ⛔ Both directions on identity. The near-duplicates above must COLLIDE; these
   * different things must NOT, or the rule is lumping, not matching.
   */
  it('C, C++ and C# are three tags, not one', () => {
    expect(new Set(['C', 'C++', 'C#'].map(taxonomySlug)).size).toBe(3);
  });

  it.each(['', '   ', '!!!', '---', '?'])('refuses %j — nothing is left', (name) => {
    expect(taxonomySlug(name)).toBeNull();
  });
});

describe('splitTagInput — the form only splits', () => {
  it('on commas, including the Chinese ones, dropping blanks', () => {
    expect(splitTagInput('Maths, maths, 数学，机器学习、 , !!!')).toEqual(['Maths', 'maths', '数学', '机器学习', '!!!']);
  });

  it('an empty field is no tags', () => {
    expect(splitTagInput('')).toEqual([]);
    expect(splitTagInput(' , ,')).toEqual([]);
  });
});

describe('parseTags — the server decides what a tag is', () => {
  it('dedupes by slug and keeps the first spelling', () => {
    expect(parseTags(['Maths', 'maths', ' MATHS ', '数学'])).toEqual({
      tags: [
        { slug: 'maths', name: 'Maths' },
        { slug: '数学', name: '数学' },
      ],
    });
  });

  it('tidies a name without slugging it', () => {
    expect(taxonomyName('  Machine   learning ')).toBe('Machine learning');
    expect(parseTags(['  Machine   learning '])).toEqual({ tags: [{ slug: 'machine-learning', name: 'Machine learning' }] });
  });

  /** ⛔ Refuses rather than quietly dropping — a post tagged differently from what I asked. */
  it('refuses a name with nothing in it', () => {
    expect(parseTags(['!!!'])).toEqual({ error: '"!!!" has no letters or digits, so it cannot be a tag' });
  });

  it('refuses too many, counted AFTER the dedupe', () => {
    const many = Array.from({ length: MAX_TAGS_PER_POST + 1 }, (_, i) => `tag ${i}`);
    expect(parseTags(many)).toHaveProperty('error');
    // ⚠️ The control: thirteen spellings of ONE tag is one tag, and is fine.
    expect(parseTags(Array.from({ length: MAX_TAGS_PER_POST + 1 }, () => 'Maths'))).toHaveProperty('tags');
  });

  it('refuses a name too long to be a tag', () => {
    expect(parseTags(['x'.repeat(41)])).toHaveProperty('error');
    expect(parseTags(['x'.repeat(40)])).toHaveProperty('tags');
  });
});
