import Link from 'next/link';
import { WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { SORT_PARAM } from '@/lib/post-sort';
import type { PostSort } from '@/lib/post-sort';

/** ⭐ #305. Absent for a list of one, where there is nothing to sort. */
export function SortLinks({ path, sort, count, locale = 'en' }: { path: string; sort: PostSort; count: number; locale?: Locale }) {
  if (count < 2) return null;
  const words = WORDS[locale].sort;
  return (
    <nav className="sortlinks" aria-label={words.label}>
      <Link href={path} aria-current={sort === 'date' ? 'true' : undefined}>
        {words.date}
      </Link>
      <Link href={`${path}?${SORT_PARAM}=title`} aria-current={sort === 'title' ? 'true' : undefined}>
        {words.title}
      </Link>
    </nav>
  );
}
