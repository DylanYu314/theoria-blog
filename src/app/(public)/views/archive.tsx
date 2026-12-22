import { SITE } from '@/site';
import Link from 'next/link';
import type { Metadata } from 'next';
import { dateIn, otherLocale, WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { db } from '@/db/client';
import { hasPosts, listArchive } from '@/db/queries/posts';
import { listPublicFolders } from '@/db/queries/folders';
import { listPublicCategories } from '@/db/queries/categories';
import { listPublicTags } from '@/db/queries/tags';
import { SORT_PARAM, sortFrom, sortPosts } from '@/lib/post-sort';
import { SortLinks } from '../SortLinks';
import { groupByMonth } from '@/lib/archive';
import { canonicalFor } from '@/seo/metadata';
import { localePath } from '@/publish/surfaces';
import { OtherLanguage } from '../OtherLanguage';
import { noneInTranslation } from './none';
// ⛔ One source for the canonical origin - see the note on the post page.
import { origin as siteOrigin } from '@/auth/webauthn';

export function archiveMeta(locale: Locale): Metadata {
  const words = WORDS[locale].archive;
  return {
    title: `${words.title} — ${SITE.name}`,
    description: words.description,
    alternates: { canonical: canonicalFor(siteOrigin(), locale, '/archive') },
  };
}

/**
 * ⭐ #244. Every published post, grouped by year and month, newest first — so the
 * home page can stop growing forever and show only the latest.
 *
 * ⛔ Not pinned-first, and grouped by `published_at`: see groupByMonth.
 */
export async function ArchiveView({
  locale,
  searchParams,
}: {
  locale: Locale;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sort = sortFrom((await searchParams)[SORT_PARAM]);
  const words = WORDS[locale];
  const posts = listArchive(db(), locale);
  if (posts.length === 0) noneInTranslation(locale);
  const years = groupByMonth(posts, locale);
  const total = years.reduce((n, y) => n + y.count, 0);
  // ⭐ #218, #305. The ways in — each only when it has something, since it 404s otherwise.
  const ways = [
    listPublicCategories(db(), locale).length > 0 && { href: '/categories', label: words.categories.title },
    listPublicTags(db(), locale).length > 0 && { href: '/tags', label: words.tags.title },
    listPublicFolders(db(), locale).length > 0 && { href: '/folders', label: words.archive.folders },
  ].filter((way) => way !== false);

  return (
    <main className="home archive">
      <header>
        <h1>{words.archive.title}</h1>
        <p className="lede">
          {words.archive.lede(total, sort === 'title')}
        </p>
        <OtherLanguage locale={locale} path="/archive" exists={hasPosts(db(), otherLocale(locale))} />
        {ways.length > 0 && (
          <p className="ways">
            {words.archive.browse}
            {ways.map((way) => (
              <Link key={way.href} href={localePath(locale, way.href)}>
                {way.label}
              </Link>
            ))}
          </p>
        )}
      </header>

      {years.length === 0 && <p className="empty">{words.empty}</p>}

      <SortLinks path={localePath(locale, '/archive')} locale={locale} sort={sort} count={total} />

      {sort === 'title' && (
        <ul className="bytitle">
          {sortPosts(posts, 'title').map((post) => (
            <li key={post.slug}>
              <span className="date">{dateIn(locale, post.publishedAt, 'monthAndYear')}</span>
              <Link href={localePath(locale, `/posts/${post.slug}`)}>{post.title}</Link>
            </li>
          ))}
        </ul>
      )}

      {sort === 'date' && years.map((year) => (
        <section key={year.year} aria-labelledby={`y${year.year}`}>
          <h2 id={`y${year.year}`}>
            {words.year(year.year)} <span className="count">{year.count}</span>
          </h2>
          {year.months.map((month) => (
            <div key={month.key}>
              <h3 id={month.key}>{month.label}</h3>
              <ul>
                {month.posts.map((post) => (
                  <li key={post.slug}>
                    <span className="date">{dateIn(locale, post.publishedAt, 'day')}</span>
                    <Link href={localePath(locale, `/posts/${post.slug}`)}>{post.title}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </main>
  );
}
