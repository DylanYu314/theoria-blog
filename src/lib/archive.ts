import type { PostListItem } from '@/db/queries/posts';
import { dateIn } from '@/i18n/words';
import type { Locale } from '@/i18n/words';

/**
 * ⭐ #244. How many posts the home page lists before it points at the archive.
 *
 * Measured, not guessed: with the 33 published posts of the seeded corpus the home
 * page was 5,687px — eight and a half screens at 657px — with two posts above the
 * fold. Ten is about two and a half screens.
 */
export const HOME_LIMIT = 10;

export interface ArchiveMonth {
  /** `2026-09`, stable for a key and an anchor. */
  key: string;
  label: string;
  posts: PostListItem[];
}

export interface ArchiveYear {
  year: number;
  count: number;
  months: ArchiveMonth[];
}

/**
 * Groups posts by the year and month they were PUBLISHED, newest first.
 *
 * ⛔ `publishedAt`, never `updatedAt`: an archive is a record of when I wrote
 * something, and fixing a typo in March must not move a September post. A test
 * uses a post edited in a different month from the one it was published in.
 *
 * ⚠️ UTC, so the month a post lands in does not depend on the server's zone.
 */
export function groupByMonth(posts: PostListItem[], locale: Locale = 'en'): ArchiveYear[] {
  const sorted = posts
    .filter((post) => post.publishedAt !== null)
    .sort((a, b) => b.publishedAt! - a.publishedAt!);

  const years: ArchiveYear[] = [];
  for (const post of sorted) {
    const date = new Date(post.publishedAt! * 1000);
    const year = date.getUTCFullYear();
    const key = `${year}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;

    let y = years.at(-1);
    if (!y || y.year !== year) years.push((y = { year, count: 0, months: [] }));
    let m = y.months.at(-1);
    if (!m || m.key !== key) {
      const label = dateIn(locale, post.publishedAt, 'month');
      y.months.push((m = { key, label, posts: [] }));
    }
    m.posts.push(post);
    y.count += 1;
  }
  return years;
}
