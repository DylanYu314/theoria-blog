import type { PostListItem } from '@/db/queries/posts';

/**
 * ⭐ #305. A listing by date (what every listing is) or by title.
 *
 * ⛔ In the url, so a sorted list is a link and works without JavaScript — and NEVER held
 * at the edge (src/proxy.ts). Cloudflare keys its cache on the query string, so
 * `/tags/maths?sort=title` would be a second copy that a publish never purges.
 */
export const SORT_PARAM = 'sort';

export type PostSort = 'date' | 'title';

/** ⚠️ Anything that is not `title` is the default order, never an error: it is a url. */
export function sortFrom(value: string | string[] | undefined): PostSort {
  return value === 'title' ? 'title' : 'date';
}

/** ⚠️ `numeric`, so "Part 10" follows "Part 9". Chinese titles sort after Latin ones. */
const byTitle = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

export function compareTitles(a: string, b: string): number {
  return byTitle.compare(a, b);
}

/** The list as handed over is already newest first; `title` is a sorted COPY of it. */
export function sortPosts(posts: PostListItem[], sort: PostSort): PostListItem[] {
  return sort === 'title' ? [...posts].sort((a, b) => compareTitles(a.title, b.title)) : posts;
}
