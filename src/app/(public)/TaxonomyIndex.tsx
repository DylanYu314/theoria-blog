import Link from 'next/link';
import type { ReactNode } from 'react';
import { WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { localePath } from '@/publish/surfaces';
import type { TagRef } from '@/lib/taxonomy-slug';

/** ⭐ #305. /tags and /categories: one component, so the two cannot drift apart. */
export function TaxonomyIndex({
  heading,
  lede,
  entries,
  hrefFor,
  locale = 'en',
  other,
}: {
  heading: string;
  lede: string;
  entries: (TagRef & { postCount: number })[];
  hrefFor: (slug: string) => string;
  locale?: Locale;
  other?: ReactNode;
}) {
  return (
    <main className="home">
      <header>
        <h1>{heading}</h1>
        <p className="lede">{lede}</p>
        {other}
      </header>
      <ul className="taxonomy">
        {entries.map((entry) => (
          <li key={entry.slug}>
            <Link href={localePath(locale, hrefFor(entry.slug))}>{entry.name}</Link>{' '}
            <span className="count">
              {WORDS[locale].posts(entry.postCount)}
            </span>
          </li>
        ))}
      </ul>
    </main>
  );
}
