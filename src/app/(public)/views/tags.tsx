import { SITE } from '@/site';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import type { Metadata } from 'next';
import { otherLocale, WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { db } from '@/db/client';
import { getTagPage, listPublicTags } from '@/db/queries/tags';
import { OtherLanguage } from '../OtherLanguage';
import { TaxonomyIndex } from '../TaxonomyIndex';
import { PostList } from '../PostList';
import { SortLinks } from '../SortLinks';
import { SORT_PARAM, sortFrom, sortPosts } from '@/lib/post-sort';
import { canonicalFor } from '@/seo/metadata';
import { localePath } from '@/publish/surfaces';
import { tagPath, taxonomySlug } from '@/lib/taxonomy-slug';
// ⛔ One source for the canonical origin - see the note on the post page.
import { origin as siteOrigin } from '@/auth/webauthn';

export type Params = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * ⚠️ Decoded here, deliberately and once. `/tags/数学` arrives percent-encoded;
 * what Next hands the page was MEASURED rather than assumed (#217) — see the
 * test, which drives the real route under next start.
 */
function slugFrom(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function tagsMeta(locale: Locale): Metadata {
  const words = WORDS[locale].tags;
  return {
    title: `${words.title} — ${SITE.name}`,
    description: words.lede,
    alternates: { canonical: canonicalFor(siteOrigin(), locale, '/tags') },
  };
}

/**
 * ⭐ #305. ⛔ 404 when there are none, like /folders and every listing (ADR-0004 D4) —
 * so it is linked from the archive when it exists, and not from the site nav.
 */
export function TagsView({ locale }: { locale: Locale }) {
  const entries = listPublicTags(db(), locale);
  if (entries.length === 0) notFound();
  const words = WORDS[locale].tags;
  return (
    <TaxonomyIndex
      heading={words.title}
      lede={words.lede}
      entries={entries}
      hrefFor={tagPath}
      locale={locale}
      other={<OtherLanguage locale={locale} path="/tags" exists={listPublicTags(db(), otherLocale(locale)).length > 0} />}
    />
  );
}

export async function tagMeta(locale: Locale, { params }: Params): Promise<Metadata> {
  const slug = slugFrom((await params).slug);
  const page = getTagPage(db(), slug, locale);
  if (!page) return {};
  return {
    title: `${page.tag.name} — ${SITE.name}`,
    description: WORDS[locale].tags.one(page.tag.name),
    alternates: { canonical: canonicalFor(siteOrigin(), locale, tagPath(slug)) },
  };
}

/**
 * ⭐ #217, ADR-0004. Every published post with this tag, newest first.
 *
 * ⛔ 404 when the tag has no PUBLISHED post — a tag only drafts carry must look
 * exactly like one that never existed (D4, D7). getTagPage returns null for
 * both, so this page cannot tell them apart either.
 */
export async function TagView({ locale, params, searchParams }: Params & { locale: Locale }) {
  const asked = slugFrom((await params).slug);

  /**
   * ⭐ ONE url per tag. `/tags/SQLite` is the same tag as `/tags/sqlite`, so it
   * redirects there permanently rather than 404ing or serving a second copy —
   * a second copy would be a second edge entry that a publish never purges.
   */
  const canonical = taxonomySlug(asked);
  if (!canonical) notFound();
  if (canonical !== asked) permanentRedirect(localePath(locale, tagPath(canonical)));

  const page = getTagPage(db(), canonical, locale);
  if (!page) notFound();
  const sort = sortFrom((await searchParams)[SORT_PARAM]);

  return (
    <main className="home">
      <header>
        <p className="kicker">
          {/* ⭐ #305. The way to the others. This page exists, so that one does too. */}
          <Link href={localePath(locale, '/tags')}>{WORDS[locale].tags.title}</Link>
        </p>
        <h1>{page.tag.name}</h1>
        <p className="lede">
          {WORDS[locale].posts(page.posts.length)}
        </p>
        <OtherLanguage locale={locale} path={tagPath(canonical)} exists={getTagPage(db(), canonical, otherLocale(locale)) !== null} />
      </header>
      <SortLinks path={localePath(locale, tagPath(canonical))} locale={locale} sort={sort} count={page.posts.length} />
      <PostList posts={sortPosts(page.posts, sort)} locale={locale} />
    </main>
  );
}
