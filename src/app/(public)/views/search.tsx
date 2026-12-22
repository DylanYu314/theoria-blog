import type { Metadata } from 'next';
import { otherLocale, WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { localePath } from '@/publish/surfaces';
import { OtherLanguage } from '../OtherLanguage';
import { PostList } from '../PostList';
import { noneInTranslation } from './none';
import { db } from '@/db/client';
import {
  MAX_PUBLIC_SEARCH_LENGTH,
  boundSearchQuery,
  hasPosts,
  searchPublishedPosts,
} from '@/db/queries/posts';

/**
 * ⭐ #216. The search a visitor can actually reach.
 *
 * ⛔ The FTS5 machinery has existed since #3 and both tokenizers since #9, wired into
 * /admin and nowhere else. #81 and #82 gave the ADMIN navigation and search; a reader
 * has had neither the whole time, and the expensive half was already built, tested and
 * shipping on the droplet.
 *
 * ⚠️ NOT added to the proxy's isCacheablePublicPath. Results vary by query string, and
 * an hour of edge cache on a search page is either a stale answer or a cache full of
 * one-off queries. That function's own comment says adding a surface means adding it
 * there deliberately — this is the deliberate decision not to.
 */

export function searchMeta(locale: Locale): Metadata {
  return {
    title: WORDS[locale].search.title,
    // ⚠️ A results page is not a page anybody should land on from Google.
    robots: { index: false, follow: true },
  };
}

export async function SearchView({
  locale,
  searchParams,
}: {
  locale: Locale;
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  if (!hasPosts(db(), locale)) noneInTranslation(locale);
  const words = WORDS[locale].search;
  const params = await searchParams;
  // ⚠️ `?q=a&q=b` arrives as an array. Taking the first is a choice, not an accident:
  // joining them would let a crafted url build a longer query than the cap allows.
  const rawParam = Array.isArray(params.q) ? params.q[0] : params.q;
  // ⭐ ONE bound, shared with the query function, so the field, the url and the index
  // cannot disagree about how long a search may be.
  const query = boundSearchQuery(rawParam ?? '');

  const asked = query.trim() !== '';
  const { items, queryUnusable } = asked
    ? searchPublishedPosts(db(), query, locale)
    : { items: [], queryUnusable: false };

  return (
    <main className="home search">
      <header>
        <h1>{words.title}</h1>
        <OtherLanguage locale={locale} path="/search" exists={hasPosts(db(), otherLocale(locale))} />
      </header>

      {/*
        ⛔ A GET form, so a search is a url I can share, bookmark and go back to.
        A POST would make the results page unreachable by link, which is most of what
        a search result is for.
      */}
      <form className="searchform" action={localePath(locale, '/search')} method="get" role="search">
        <label htmlFor="q">{words.ask}</label>
        <input
          id="q"
          name="q"
          type="search"
          defaultValue={query}
          maxLength={MAX_PUBLIC_SEARCH_LENGTH}
          placeholder={words.hint}
          autoComplete="off"
        />
        <button type="submit">{words.button}</button>
      </form>

      {!asked && <p className="empty">{words.start}</p>}

      {/*
        ⚠️ THREE outcomes, not two. "Nothing matched" and "there was nothing in that
        query to match with" are different answers — punctuation only, or a single
        character the trigram index cannot use (#9) — and collapsing them into one
        message is how a working search looks broken.
      */}
      {asked && queryUnusable && (
        <p className="empty">{words.unusable}</p>
      )}

      {asked && !queryUnusable && items.length === 0 && (
        <p className="empty">{words.none(query.trim())}</p>
      )}

      {items.length > 0 && (
        <>
          <p className="meta">{words.found(items.length)}</p>
          <PostList posts={items} locale={locale} />
        </>
      )}
    </main>
  );
}
