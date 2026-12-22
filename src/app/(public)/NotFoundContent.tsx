import Link from 'next/link';
import { WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { localePath } from '@/publish/surfaces';
import { MAX_PUBLIC_SEARCH_LENGTH } from '@/db/queries/posts';

/**
 * ⛔ #250. What a reader sees at a dead link — a post I deleted (#154 keeps those
 * 404), or a typo in a link somebody else wrote. Next's default said "This page
 * could not be found." and carried no links at all, so a stranger could not even
 * see that a blog was here.
 *
 * Shared by the two not-found boundaries, which differ only in what surrounds it:
 * see src/app/not-found.tsx.
 *
 * ⛔ #139: nothing here may depend on the url asked for, and there is no "sign
 * in" link, ever. A logged-out /admin path is rewritten to this page, and guard 2
 * checks its bytes against a missing page fetched in the same run.
 */
export function NotFoundContent({ locale = 'en' }: { locale?: Locale }) {
  const { notFound: words, search } = WORDS[locale];
  return (
    <main className="home">
      <h1>{words.title}</h1>
      <p>
        {words.before}
        <Link href={localePath(locale, '/')}>{words.link}</Link>
        {words.after}
      </p>
      <form className="searchform" action={localePath(locale, '/search')} method="get" role="search">
        <label htmlFor="q">{words.label}</label>
        <input id="q" name="q" type="search" maxLength={MAX_PUBLIC_SEARCH_LENGTH} placeholder={search.hint} autoComplete="off" />
        <button type="submit">{search.button}</button>
      </form>
    </main>
  );
}
