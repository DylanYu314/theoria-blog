import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { EMOJI, EMOJI_GROUPS as DATA_GROUPS } from '../src/editor/emoji-data';
import {
  CATEGORY_ICONS,
  EMOJI_GROUPS,
  PLACEHOLDER_CATEGORIES,
  SKIN_TONES,
  allEmoji,
  emojiCategories,
  searchEmoji,
  withSkinTone,
} from '../src/editor/emoji';
import { buildEmojiData, render } from '../ops/generate-emoji';

/**
 * ⭐ Issue #148. The panel offered forty hand-picked emoji because a full set
 * "would be megabytes shipped to a reader's browser". A reader's browser never
 * loads it — the panel is admin-only, behind a session, on routes guard 2
 * asserts are refused when logged out.
 */

describe('the generated dataset', () => {
  it('⛔ the control - it is actually populated', () => {
    // Every assertion below is trivially true of an empty dataset.
    expect(EMOJI.length).toBeGreaterThan(1500);
    expect(DATA_GROUPS.length).toBeGreaterThanOrEqual(8);
  });

  /**
   * ⛔ A committed generated file can drift from its generator, and vigilance is
   * not a fix. This re-runs the generator's own transformation — imported, not
   * reimplemented — and asserts the file on disk still matches.
   */
  it('matches what the generator produces today', () => {
    const expected = render(buildEmojiData());
    const actual = readFileSync('src/editor/emoji-data.ts', 'utf8');
    expect(actual).toBe(expected);
  });

  it('every row has an emoji, a name and a real group', () => {
    for (const row of EMOJI) {
      expect(row.e.length, `${row.n} has no emoji`).toBeGreaterThan(0);
      expect(row.n.length, `${row.e} has no name`).toBeGreaterThan(0);
      expect(DATA_GROUPS[row.g], `${row.e} points at group ${row.g}`).toBeTruthy();
    }
  });
});

describe('searching by name', () => {
  it('finds an emoji by its Unicode name', () => {
    expect(searchEmoji(EMOJI, 'thumbs up').map((r) => r.e)).toContain('👍');
  });

  /**
   * ⛔ And with the space left out, which is how I actually type. I wrote this
   * test believing the slug was `thumbsup`; it is `thumbs_up`, so the test
   * failed and was right to — nothing in the data matched a spaceless query at
   * all. The search collapses spaces as well as keeping them.
   */
  it('and with the space left out', () => {
    expect(searchEmoji(EMOJI, 'thumbsup').map((r) => r.e)).toContain('👍');
    expect(searchEmoji(EMOJI, 'redheart').map((r) => r.e)).toContain('❤️');
  });

  it('matches all the words, not any of them', () => {
    const results = searchEmoji(EMOJI, 'red heart');
    expect(results.map((r) => r.e)).toContain('❤️');
    // "red apple" must not come back for "red heart".
    expect(results.every((r) => `${r.n} ${r.k}`.toLowerCase().includes('heart'))).toBe(true);
  });

  /**
   * ⭐ An empty result, with the half that makes it mean something. "A search
   * matching nothing returns nothing" has passed in this repo with the entire
   * filter deleted, so it is asserted ALONGSIDE a search that does match.
   */
  it('returns nothing for a term that matches nothing, while the list is full', () => {
    expect(searchEmoji(EMOJI, 'zzzznotanemoji')).toEqual([]);
    expect(searchEmoji(EMOJI, 'cat').length).toBeGreaterThan(0);
    expect(EMOJI.length).toBeGreaterThan(1500);
  });

  it('an empty query returns nothing rather than everything', () => {
    expect(searchEmoji(EMOJI, '')).toEqual([]);
    expect(searchEmoji(EMOJI, '   ')).toEqual([]);
  });
});

describe('skin tones', () => {
  /**
   * ⛔ Known-correct sequences, by code point. This is the logic that is easy to
   * get subtly wrong and impossible to eyeball: every one of these renders as
   * "a person" either way, and only the code points say whether it is right.
   */
  const medium = '\u{1F3FD}';

  it('appends the modifier to a simple emoji', () => {
    expect(withSkinTone('👍', medium)).toBe('\u{1F44D}\u{1F3FD}');
  });

  /**
   * ⛔ A ZWJ sequence: the modifier belongs to the PERSON, not the end of the
   * string. 👨‍💻 is U+1F468 ZWJ U+1F4BB and the toned form puts the modifier
   * after U+1F468.
   */
  it('inserts it after the base of a ZWJ sequence, not at the end', () => {
    const manTechnologist = '\u{1F468}‍\u{1F4BB}';
    expect(withSkinTone(manTechnologist, medium)).toBe('\u{1F468}\u{1F3FD}‍\u{1F4BB}');
  });

  /**
   * ⛔ A trailing variation selector is REPLACED, not kept. ✌️ is U+270C U+FE0F
   * and the toned form is U+270C U+1F3FD — keeping both leaves a stray character
   * that renders as a box on some platforms.
   */
  it('replaces a variation selector rather than keeping it', () => {
    expect(withSkinTone('✌️', medium)).toBe('✌\u{1F3FD}');
  });

  /** ⚠️ "No modifier" is a real choice and the default one. */
  it('leaves the emoji alone when no tone is chosen', () => {
    expect(withSkinTone('👍', null)).toBe('👍');
  });

  it('offers the five Fitzpatrick modifiers and a default', () => {
    expect(SKIN_TONES).toHaveLength(6);
    expect(SKIN_TONES[0].modifier).toBeNull();
    const modifiers = SKIN_TONES.slice(1).map((t) => t.modifier);
    expect(new Set(modifiers).size).toBe(5);
    for (const modifier of modifiers) {
      expect(modifier!.codePointAt(0)!).toBeGreaterThanOrEqual(0x1f3fb);
      expect(modifier!.codePointAt(0)!).toBeLessThanOrEqual(0x1f3ff);
    }
  });

  /** ⭐ And the dataset knows which emoji this applies to at all. */
  it('the dataset marks the emoji that support a tone', () => {
    const supporting = EMOJI.filter((r) => r.t === 1);
    expect(supporting.length).toBeGreaterThan(100);
    expect(supporting.map((r) => r.e)).toContain('👍');
    // ⛔ The other direction: a smiley takes no modifier.
    expect(EMOJI.find((r) => r.e === '😀')?.t).toBeUndefined();
  });
});

/**
 * ⭐ Issue #185. Search was the only way in, and it only works when I already
 * know the word the dataset uses. The groups were in the data all along and had
 * never been shown.
 */
describe('browsing by category', () => {
  const categories = emojiCategories(DATA_GROUPS, EMOJI);

  it('⛔ the control - there are categories and they hold emoji', () => {
    expect(categories.length).toBe(DATA_GROUPS.length);
    expect(categories.every((category) => category.rows.length > 0)).toBe(true);
  });

  /**
   * ⛔ Different tabs must show DIFFERENT emoji. "Each category is non-empty"
   * is also true of nine tabs all showing the same 1,914 rows, which is exactly
   * what a group filter that forgot to filter would produce.
   */
  it('⛔ two categories show different emoji, not the same list', () => {
    // ⚠️ By NAME, not by index. An index here is a second place that has to
    // agree with the generator's ordering.
    const rowsOf = (label: string) =>
      categories.find((category) => category.label === label)?.rows.map((row) => row.e) ?? [];
    const smileys = rowsOf('Smileys & Emotion');
    const food = rowsOf('Food & Drink');

    // ⛔ Two empty lists do not overlap either. Both halves must be real first.
    expect(smileys.length).toBeGreaterThan(50);
    expect(food.length).toBeGreaterThan(50);

    expect(smileys).not.toEqual(food);
    expect(smileys.some((emoji) => food.includes(emoji))).toBe(false);
  });

  /**
   * ⛔ EVERY emoji must be reachable. A row whose group fell outside the list
   * would be in the file, in no tab, and findable only by someone who already
   * knew its name — which is the problem this issue is about.
   */
  it('⛔ the categories together are the whole set, each row exactly once', () => {
    const seen = categories.flatMap((category) => category.rows.map((row) => row.e));

    expect(seen.length).toBe(EMOJI.length);
    expect(new Set(seen).size).toBe(EMOJI.length);
  });

  it('⚠️ every generated group name has an icon of its own', () => {
    for (const label of DATA_GROUPS) {
      expect(CATEGORY_ICONS[label], `${label} has no icon`).toBeTruthy();
    }
  });

  /**
   * ⚠️ The placeholders are shown disabled while the dataset loads, so the tab
   * row cannot reflow when it arrives. That is only true if they are in the same
   * ORDER as the real thing.
   */
  it('⚠️ the placeholder tabs match the real ones in order and icon', () => {
    expect(PLACEHOLDER_CATEGORIES.map((tab) => tab.label)).toEqual(
      categories.map((tab) => tab.label),
    );
    expect(PLACEHOLDER_CATEGORIES.map((tab) => tab.icon)).toEqual(
      categories.map((tab) => tab.icon),
    );
  });

  it('and they carry no rows, so nothing is renderable before the data lands', () => {
    expect(PLACEHOLDER_CATEGORIES.every((tab) => tab.rows.length === 0)).toBe(true);
  });

  /**
   * ⚠️ A row pointing at a group that does not exist would be dropped silently
   * by the bucketing. This proves the union assertion above can SEE that — it is
   * the control for the control.
   */
  it('⛔ and a row in no group would be caught rather than lost quietly', () => {
    /**
     * ⚠️ NOT a real emoji. I first used 🛸, which is already in Travel & Places —
     * so the assertion failed on the genuine row and told me nothing about the
     * stray one. A fixture must fail only the rule it is testing.
     */
    const stray = { e: 'STRAY', n: 'not a real emoji', k: 'not a real emoji', g: 99 };
    const result = emojiCategories(DATA_GROUPS, [...EMOJI, stray]);
    const seen = result.flatMap((category) => category.rows.map((row) => row.e));

    expect(seen).not.toContain('STRAY');
    expect(seen.length).toBe(EMOJI.length);
  });
});

describe('the quick set still exists', () => {
  /**
   * ⚠️ Not a fallback — a first screen. Opening the panel to a spinner when nine
   * times in ten I want ⭐ or ⚠️ would be worse than the panel this replaces.
   */
  it('is small, non-empty, and free of duplicates', () => {
    const all = allEmoji();
    expect(all.length).toBeGreaterThanOrEqual(20);
    expect(new Set(all).size).toBe(all.length);
    expect(EMOJI_GROUPS.length).toBeGreaterThanOrEqual(3);
  });
});

/**
 * ⛔ THE 118 KB MUST NOT BE IN THE ADMIN PAGE'S INITIAL PAYLOAD.
 *
 * Measured against a production build: the dataset lands in its own chunk, and
 * `/admin/posts/new` references it **zero** times while referencing 11 other
 * chunks. That measurement needs `next build`, so it cannot live here — what
 * lives here is the property that makes it true, with a control proving the
 * matcher can see a static import when there is one.
 *
 * ⚠️ "Lazy" is a claim about a bundler, and bundlers inline small modules. This
 * one is 118 KB, so it will not be inlined — but the assertion is about the
 * import, not about my confidence in the threshold.
 */
describe('the dataset is not in the initial payload', () => {
  const toolbar = readFileSync('src/editor/Toolbar.tsx', 'utf8');
  const emoji = readFileSync('src/editor/emoji.ts', 'utf8');

  /** A static VALUE import of the data module. `import type` does not count. */
  const staticValueImport = (source: string) =>
    /^import\s+(?!type\b)[^;]*from\s+'\.\/emoji-data'/m.test(source);

  it('the toolbar reaches it by dynamic import', () => {
    expect(toolbar).toContain("import('./emoji-data')");
  });

  it('and never by a static one', () => {
    expect(staticValueImport(toolbar), 'Toolbar.tsx statically imports the dataset').toBe(false);
    expect(staticValueImport(emoji), 'emoji.ts statically imports the dataset').toBe(false);
  });

  /**
   * ⛔ The control. Without it, `staticValueImport` returning false everywhere
   * could mean the regex matches nothing at all — which is indistinguishable
   * from the property holding.
   */
  it('and the matcher can actually see a static import', () => {
    expect(staticValueImport("import { EMOJI } from './emoji-data';")).toBe(true);
    expect(staticValueImport("import type { EmojiRecord } from './emoji-data';")).toBe(false);
  });

  /** ⚠️ emoji.ts pulls the TYPE only, which erases at compile time. */
  it('emoji.ts takes the type and nothing else', () => {
    expect(emoji).toContain("import type { EmojiRecord } from './emoji-data'");
  });
});

/**
 * ⛔ The package must stay a devDependency.
 *
 * It is 838 KB of JSON and the runtime never needs it — `emoji-data.ts` is
 * generated from it and committed.
 *
 * ⚠️ I wrote here that the Dockerfile installs with `--omit=dev`, so a
 * devDependency "cannot reach the image". That is false: it runs a plain
 * `npm ci`. What actually keeps the package out is Next's standalone TRACING —
 * the runtime image gets `.next/standalone/node_modules`, which holds only what
 * the build traced.
 *
 * ⭐ Measured on a real build, with a control: 60 packages traced, `next` among
 * them, `unicode-emoji-json` not. That check needs `next build`, so it cannot
 * live in this suite — what lives here is the cheaper property underneath it. A
 * package in `dependencies` AND imported by app code would be traced; keeping it
 * in `devDependencies` is the line that says it never should be.
 */
describe('the source package does not ship', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    scripts?: Record<string, string>;
  };

  it('is a devDependency and not a dependency', () => {
    expect(pkg.devDependencies?.['unicode-emoji-json'], 'not a devDependency').toBeTruthy();
    expect(pkg.dependencies?.['unicode-emoji-json'], 'it has become a runtime dependency').toBeUndefined();
  });

  /** ⛔ The control: the two lists are real and distinguishable. */
  it('and the check can tell the two lists apart', () => {
    expect(Object.keys(pkg.dependencies ?? {}).length).toBeGreaterThan(0);
    expect(pkg.dependencies?.next, 'next should be a runtime dependency').toBeTruthy();
    expect(pkg.devDependencies?.next).toBeUndefined();
  });

  it('and the generator is runnable by name', () => {
    expect(pkg.scripts?.['emoji:generate']).toContain('ops/generate-emoji.ts');
  });
});
