import type { EmojiRecord } from './emoji-data';

/**
 * The emoji panel's logic (#70, widened in #148).
 *
 * ⛔ THE WHOLE SET NOW, not a curated forty.
 *
 * This file used to argue that a full dataset "would be megabytes shipped to a
 * reader's browser for a picker only I ever open". A reader's browser never
 * loads it: the panel is in the admin bundle, behind a session, on routes guard
 * 2 asserts are refused when logged out. The sentence was true about a reader
 * and the panel is not on a reader's page, so it was never the right test.
 *
 * ⚠️ What that comment got right, and what still holds: an emoji IS text.
 * Inserting one is `insertContent()` — no node, no mark, no schema change, and
 * nothing for the sanitiser to allow. Nothing here touches publish.ts.
 *
 * ⭐ The 1,914-row dataset lives in the generated `emoji-data.ts` and is reached
 * by a DYNAMIC import, so it is not in the admin page's initial payload. QUICK
 * below is what the panel shows before it arrives.
 */

export interface EmojiGroup {
  label: string;
  emoji: string[];
}

/**
 * ⭐ The ones I actually reach for, shown instantly.
 *
 * ⚠️ Not a fallback for the full set — a first screen. Opening the panel to a
 * spinner, when nine times in ten I want ⭐ or ⚠️, would be a worse panel than
 * the one this replaces.
 */
export const EMOJI_GROUPS: EmojiGroup[] = [
  {
    label: 'Notes',
    emoji: ['⭐', '⚠️', '⛔', 'ⓘ', '✅', '❌', '💡', '📌', '🔍', '🧪'],
  },
  {
    label: 'Building',
    emoji: ['🔧', '🔨', '⚙️', '🧱', '🚀', '📦', '🐛', '🔒', '🗄️', '📊'],
  },
  {
    label: 'Writing',
    emoji: ['✍️', '📝', '📚', '🔗', '💬', '👉', '←', '→', '↑', '↓'],
  },
  {
    label: 'Feeling',
    emoji: ['🙂', '🎉', '🤔', '😅', '👍', '👀', '🔥', '☕', '🌱', '🧠'],
  },
];

/** Flat list, for the tests and for a keyboard-navigable grid. */
export function allEmoji(): string[] {
  return EMOJI_GROUPS.flatMap((group) => group.emoji);
}

/**
 * The five Fitzpatrick modifiers, in Unicode order.
 *
 * ⚠️ `null` first, and it is not padding: "no modifier" is a real choice and the
 * default one, and a picker with no way back to it is a picker that has taken a
 * decision away.
 */
export const SKIN_TONES = [
  { label: 'Default', modifier: null },
  { label: 'Light', modifier: '\u{1F3FB}' },
  { label: 'Medium-light', modifier: '\u{1F3FC}' },
  { label: 'Medium', modifier: '\u{1F3FD}' },
  { label: 'Medium-dark', modifier: '\u{1F3FE}' },
  { label: 'Dark', modifier: '\u{1F3FF}' },
] as const;

export type SkinTone = (typeof SKIN_TONES)[number]['modifier'];

/**
 * ⛔ A modifier goes after the BASE code point, not on the end of the string.
 *
 * `👨‍💻` is U+1F468 ZWJ U+1F4BB, and its medium-tone form is
 * U+1F468 U+1F3FD ZWJ U+1F4BB — the modifier belongs to the person, not to the
 * sequence. Appending it to the end produces a different thing, or nothing.
 *
 * ⚠️ And a trailing U+FE0F is REPLACED, not kept: `✌️` is U+270C U+FE0F, and the
 * toned form is U+270C U+1F3FD. The variation selector and the modifier both say
 * "render this as emoji", and keeping both leaves a stray character that renders
 * as a box on some platforms.
 */
/**
 * ⚠️ Named, not typed inline. It was a LITERAL U+FE0F in the source here — an
 * invisible character in a comparison, which no diff can show and no reviewer
 * can see. A break I wrote to test this rule matched nothing because of it, and
 * passed.
 */
const VARIATION_SELECTOR_16 = '\uFE0F';

export function withSkinTone(emoji: string, modifier: SkinTone): string {
  if (!modifier) return emoji;
  const points = [...emoji];
  if (points.length === 0) return emoji;
  const rest = points[1] === VARIATION_SELECTOR_16 ? points.slice(2) : points.slice(1);
  return [points[0], modifier, ...rest].join('');
}

/**
 * ⭐ #185. Browsing, which is how I actually look for an emoji.
 *
 * ⛔ Search was the only way in, and it only works when I already know the word
 * the dataset uses. On a phone I flick between 😀 🐶 🍔 ⚽ and look — so the
 * generated groups, which were already in the data and were never shown, become
 * tabs.
 *
 * ⚠️ One icon per group, by NAME rather than by index: the group order is the
 * dataset's, not mine, and an index here would silently point at the wrong
 * category the day unicode-emoji-json reorders them. A test asserts every
 * generated name has an icon.
 */
export const CATEGORY_ICONS: Readonly<Record<string, string>> = {
  'Smileys & Emotion': '😀',
  'People & Body': '👋',
  'Animals & Nature': '🐶',
  'Food & Drink': '🍔',
  'Travel & Places': '✈️',
  Activities: '⚽',
  Objects: '💡',
  Symbols: '❤️',
  Flags: '🚩',
};

export interface EmojiCategory {
  index: number;
  label: string;
  icon: string;
  rows: EmojiRecord[];
}

/**
 * The dataset split into its groups, in the dataset's own order.
 *
 * ⛔ EVERY row lands in exactly one category, and a test asserts the union is
 * the whole set. A row whose group is outside the list would otherwise become
 * unreachable — present in the file, in no tab, and invisible to anyone who does
 * not know its name to search for.
 */
export function emojiCategories(
  groups: readonly string[],
  rows: readonly EmojiRecord[],
): EmojiCategory[] {
  const categories = groups.map((label, index) => ({
    index,
    label,
    icon: CATEGORY_ICONS[label] ?? '',
    rows: [] as EmojiRecord[],
  }));
  for (const row of rows) categories[row.g]?.rows.push(row);
  // ⚠️ The icon falls back to the group's own first emoji rather than to
  // nothing: a tab with no glyph is a tab nobody can aim at.
  for (const category of categories) {
    if (!category.icon) category.icon = category.rows[0]?.e ?? '•';
  }
  return categories;
}

/**
 * ⚠️ The same tabs, shown DISABLED while the dataset loads, so the row does not
 * appear a moment after the panel and move everything under the pointer.
 *
 * ⛔ A test asserts these are in the same order as the real ones. A placeholder
 * row that reshuffles when the data arrives is the reflow this exists to avoid,
 * wearing a disguise.
 */
export const PLACEHOLDER_CATEGORIES: EmojiCategory[] = Object.entries(CATEGORY_ICONS).map(
  ([label, icon], index) => ({ index, label, icon, rows: [] }),
);

/**
 * Search by name, and by the name with its spaces removed.
 *
 * ⚠️ I first wrote that the name and the slug "differ in ways I would notice".
 * They do not: 👍 is `thumbs up` and `thumbs_up`, the same words either way. The
 * real gap is the SPACE — someone typing `thumbsup` in one breath gets nothing
 * from a haystack that only ever contains "thumbs up", and an empty result reads
 * as "there is no such emoji" rather than "put a space in".
 *
 * ⚠️ Every word must match, not any: "red heart" must not return the red apple.
 */
export function searchEmoji(rows: readonly EmojiRecord[], query: string): EmojiRecord[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [];
  const words = needle.split(/\s+/);
  return rows.filter((row) => {
    const spaced = `${row.n} ${row.k}`.toLowerCase();
    const haystack = `${spaced} ${spaced.replace(/[\s_]+/g, '')}`;
    return words.every((word) => haystack.includes(word));
  });
}
