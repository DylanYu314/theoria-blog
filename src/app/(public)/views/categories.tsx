import { SITE } from '@/site';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import type { Metadata } from 'next';
import { otherLocale, WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { db } from '@/db/client';
import { getCategoryPage, listPublicCategories } from '@/db/queries/categories';
import { canonicalFor } from '@/seo/metadata';
import { localePath } from '@/publish/surfaces';
import { categoryPath, taxonomySlug } from '@/lib/taxonomy-slug';
import { OtherLanguage } from '../OtherLanguage';
import { TaxonomyIndex } from '../TaxonomyIndex';
import { PostList } from '../PostList';
import { SortLinks } from '../SortLinks';
import { SORT_PARAM, sortFrom, sortPosts } from '@/lib/post-sort';
// ⛔ One source for the canonical origin - see the note on the post page.
import { origin as siteOrigin } from '@/auth/webauthn';

export type Params = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function slugFrom(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function categoriesMeta(locale: Locale): Metadata {
  const words = WORDS[locale].categories;
  return {
    title: `${words.title} — ${SITE.name}`,
    description: words.lede,
    alternates: { canonical: canonicalFor(siteOrigin(), locale, '/categories') },
  };
}

/**
 * ⭐ #305. ⛔ 404 when there are none, like /folders and every listing (ADR-0004 D4) —
 * so it is linked from the archive when it exists, and not from the site nav.
 */
export function CategoriesView({ locale }: { locale: Locale }) {
  const entries = listPublicCategories(db(), locale);
  if (entries.length === 0) notFound();
  const words = WORDS[locale].categories;
  return (
    <TaxonomyIndex
      heading={words.title}
      lede={words.lede}
      entries={entries}
      hrefFor={categoryPath}
      locale={locale}
      other={<OtherLanguage locale={locale} path="/categories" exists={listPublicCategories(db(), otherLocale(locale)).length > 0} />}
    />
  );
}

export async function categoryMeta(locale: Locale, { params }: Params): Promise<Metadata> {
  const slug = slugFrom((await params).slug);
  const page = getCategoryPage(db(), slug, locale);
  if (!page) return {};
  return {
    title: `${page.category.name} — ${SITE.name}`,
    description: WORDS[locale].categories.one(page.category.name),
    alternates: { canonical: canonicalFor(siteOrigin(), locale, categoryPath(slug)) },
  };
}

/**
 * ⭐ #242, ADR-0004. Every published post in this category, newest first.
 *
 * ⛔ 404 when no PUBLISHED post is in it (D4, D7), and a 308 from any other
 * spelling to the one canonical url — as the tag page does, for the same reason.
 */
export async function CategoryView({ locale, params, searchParams }: Params & { locale: Locale }) {
  const asked = slugFrom((await params).slug);
  const canonical = taxonomySlug(asked);
  if (!canonical) notFound();
  if (canonical !== asked) permanentRedirect(localePath(locale, categoryPath(canonical)));

  const page = getCategoryPage(db(), canonical, locale);
  if (!page) notFound();
  const sort = sortFrom((await searchParams)[SORT_PARAM]);

  return (
    <main className="home">
      <header>
        <p className="kicker">
          {/* ⭐ #305. The way to the others. This page exists, so that one does too. */}
          <Link href={localePath(locale, '/categories')}>{WORDS[locale].categories.title}</Link>
        </p>
        <h1>{page.category.name}</h1>
        <p className="lede">
          {WORDS[locale].posts(page.posts.length)}
        </p>
        <OtherLanguage locale={locale} path={categoryPath(canonical)} exists={getCategoryPage(db(), canonical, otherLocale(locale)) !== null} />
      </header>
      <SortLinks path={localePath(locale, categoryPath(canonical))} locale={locale} sort={sort} count={page.posts.length} />
      <PostList posts={sortPosts(page.posts, sort)} locale={locale} />
    </main>
  );
}
