import { splitTagInput, taxonomyName, taxonomySlug } from '@/lib/taxonomy-slug';
import type { TagRef } from '@/lib/taxonomy-slug';

/** ⭐ #304. How many tags show before I type. The rest are counted, never silently missing. */
export const CHIP_LIMIT = 20;

/** The separators splitTagInput splits on: what is after the last one is still being typed. */
const LAST_FRAGMENT = /[^,，、]*$/;

const folded = (text: string) => taxonomyName(text).toLowerCase();

/**
 * ⭐ #304. Which tags to offer, given the field as it stands.
 *
 * The last piece narrows the row — unless it already IS a tag I have used. Reopening a
 * post tagged "Maths" is not a search for "Maths", and narrowing on it would hide
 * every other tag until I typed a comma.
 */
export function tagsToOffer(text: string, known: TagRef[]): { offered: TagRef[]; typing: string } {
  const last = (LAST_FRAGMENT.exec(text)?.[0] ?? '').trim();
  const typing = known.some((tag) => tag.slug === taxonomySlug(last)) ? '' : last;
  const taken = new Set(splitTagInput(text).map((name) => taxonomySlug(name)));
  const needle = folded(typing);
  return {
    typing,
    offered: known.filter((tag) => !taken.has(tag.slug) && folded(tag.name).includes(needle)),
  };
}

/** The field after a chip is chosen: it REPLACES a half-typed name, and otherwise is added. */
export function withTag(text: string, typing: string, name: string): string {
  const kept = typing ? text.replace(LAST_FRAGMENT, '') : text;
  const trimmed = kept.replace(/[,，、\s]+$/, '');
  return trimmed ? `${trimmed}, ${name}` : name;
}

/** ⭐ #217, narrowed as I type since #304. */
export function TagChips({ text, known, onChange }: { text: string; known: TagRef[]; onChange: (text: string) => void }) {
  if (known.length === 0) return null;
  const { offered, typing } = tagsToOffer(text, known);
  if (offered.length === 0) return null;
  const hidden = offered.length - CHIP_LIMIT;
  return (
    <div className="tagsuggest" role="group" aria-label="Tags used before">
      <span className="hint">{typing ? 'Matching:' : 'Used before:'}</span>
      {offered.slice(0, CHIP_LIMIT).map((tag) => (
        <button key={tag.slug} type="button" className="tagchip" onClick={() => onChange(withTag(text, typing, tag.name))}>
          {tag.name}
        </button>
      ))}
      {hidden > 0 && <span className="hint">and {hidden} more — type to find one</span>}
    </div>
  );
}

/**
 * ⭐ #304. Every category I have, without typing a letter. Click to choose, click the
 * chosen one to clear it.
 *
 * ⛔ Instead of the <datalist> from #242, not beside it: a browser shows a datalist only
 * after I type or double-click, so it was a feature with no visible way in. And ALL of
 * them, always — narrowing to what the field holds would leave one chip once one is chosen.
 */
export function CategoryChips({ text, known, onChange }: { text: string; known: TagRef[]; onChange: (text: string) => void }) {
  if (known.length === 0) return null;
  const chosen = taxonomySlug(text);
  return (
    <div className="tagsuggest" role="group" aria-label="My categories">
      <span className="hint">Mine:</span>
      {known.map((category) => {
        const pressed = category.slug === chosen;
        return (
          <button
            key={category.slug}
            type="button"
            className="tagchip"
            aria-pressed={pressed}
            onClick={() => onChange(pressed ? '' : category.name)}
          >
            {category.name}
          </button>
        );
      })}
    </div>
  );
}
