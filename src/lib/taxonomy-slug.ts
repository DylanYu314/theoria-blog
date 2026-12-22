/**
 * ⭐ ADR-0004 D1. The one slug rule for tags, categories and folders — a slug is
 * the identity, so `Maths` and `maths` are one tag.
 *
 * ⛔ Any script's letters and digits are KEPT. `数学` stays `数学`: an ASCII-only
 * rule would turn every Chinese tag into the empty string, and a transliteration
 * would be wrong for every reader who reads Chinese.
 *
 * ⛔ `+` is kept and `#` becomes `-sharp`, because otherwise `C`, `C++` and `C#`
 * are one tag — three different things under one name.
 *
 * Returns null when nothing is left: `!!!` is not a tag.
 */
export function taxonomySlug(name: string): string | null {
  const slug = name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/#/g, '-sharp')
    .replace(/[^\p{L}\p{N}+]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? null : slug;
}

/** ⚠️ A display name, tidied but not slugged: `  Machine   learning ` → `Machine learning`. */
export function taxonomyName(name: string): string {
  return name.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

/**
 * The tag field as I type it → names. Splits on commas, the Chinese ones too.
 * ⚠️ Splitting ONLY: de-duplication by slug is parseTags' job on the server, so
 * there is one rule for it, not two that could disagree.
 */
export function splitTagInput(input: string): string[] {
  return input
    .split(/[,，、]/)
    .map((name) => name.trim())
    .filter((name) => name !== '');
}

/**
 * ⛔ #262. THE url of a tag page — the one a link points at, the one the edge
 * caches, and therefore the one a publish must purge. Encoded, because `数学` and
 * `c++` are slugs: a reader requests `/tags/%E6%95%B0%E5%AD%A6`, and a purge of
 * `/tags/数学` is a different string. Every caller builds it here, so they cannot
 * disagree again.
 */
export function tagPath(slug: string): string {
  return `/tags/${encodeURIComponent(slug)}`;
}

/** A tag as stored: the slug is its identity, the name how it is shown. */
export interface TagRef {
  slug: string;
  name: string;
}

/** ⛔ Bounds, so a paste cannot make a thousand tags or one a page long. */
export const MAX_TAGS_PER_POST = 12;
export const MAX_TAG_NAME_LENGTH = 40;

/**
 * ⭐ #217. Names as typed → tags, deduplicated by slug with the first spelling
 * kept (ADR-0004 D1). ⛔ Refuses rather than trims: silently dropping the
 * thirteenth tag would publish a post that is not tagged the way I asked.
 */
export function parseTags(names: string[]): { tags: TagRef[] } | { error: string } {
  const seen = new Map<string, string>();
  for (const raw of names) {
    const name = taxonomyName(raw);
    if (name === '') continue;
    if (name.length > MAX_TAG_NAME_LENGTH) {
      return { error: `the tag "${name.slice(0, 20)}…" is longer than ${MAX_TAG_NAME_LENGTH} characters` };
    }
    const slug = taxonomySlug(name);
    if (!slug) return { error: `"${name}" has no letters or digits, so it cannot be a tag` };
    if (!seen.has(slug)) seen.set(slug, name);
  }
  if (seen.size > MAX_TAGS_PER_POST) {
    return { error: `a post can have at most ${MAX_TAGS_PER_POST} tags; this one has ${seen.size}` };
  }
  return { tags: [...seen].map(([slug, name]) => ({ slug, name })) };
}


/**
 * ⭐ #242, ADR-0004 D2. THE url of a category page — encoded, for the reason
 * #262 found with tags: the link, the edge's cache key and the purge must be one
 * string, and `生活` is a slug.
 */
export function categoryPath(slug: string): string {
  return `/categories/${encodeURIComponent(slug)}`;
}

/**
 * ⭐ #218, ADR-0004 D3. THE url of a folder page, encoded for the same reason.
 */
export function folderPath(slug: string): string {
  return `/folders/${encodeURIComponent(slug)}`;
}

/**
 * ⭐ #218. A post read THROUGH a folder: its next and previous follow that folder.
 * ⛔ Never cached at the edge — see src/proxy.ts — so nothing ever purges it.
 */
export const FOLDER_PARAM = 'folder';

export function postInFolderPath(postSlug: string, folderSlug: string): string {
  return `/posts/${postSlug}?${FOLDER_PARAM}=${encodeURIComponent(folderSlug)}`;
}

/**
 * ⭐ #242. A category as typed → one category, or none.
 *
 * ⛔ An empty field is `null` — "no category" — never an error. And the same slug
 * rule as tags, so `Engineering` and `engineering` are one category.
 */
export function parseCategory(raw: string): { category: TagRef | null } | { error: string } {
  const name = taxonomyName(raw);
  if (name === '') return { category: null };
  if (name.length > MAX_TAG_NAME_LENGTH) {
    return { error: `the category "${name.slice(0, 20)}…" is longer than ${MAX_TAG_NAME_LENGTH} characters` };
  }
  const slug = taxonomySlug(name);
  if (!slug) return { error: `"${name}" has no letters or digits, so it cannot be a category` };
  return { category: { slug, name } };
}
