import Link from 'next/link';
import { WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { localePath } from '@/publish/surfaces';
import { ThemeChoice } from './ThemeChoice';

/**
 * ⭐ #216. A visitor had no navigation at all — #81 and #82 gave the ADMIN its
 * nav and its search, and the public side has been a flat list of every published
 * post and nothing else. At fifty posts that is a wall.
 *
 * ⛔ Rendered by the LAYOUT, so it cannot be forgotten by a page — and a
 * component, not markup in that layout, because of #250: the page a stranger is
 * most likely to land on unplanned, a url that matches no route, renders the ROOT
 * not-found, which never reaches the `(public)` layout. One component used by
 * both cannot drift into two navs.
 *
 * ⚠️ Nothing here links into /admin. Those paths answer 404 when logged out by
 * design (#139), so a link would be a dead end for every reader and a signpost
 * for anybody probing.
 */
export function SiteNav({ locale = 'en' }: { locale?: Locale }) {
  const words = WORDS[locale].nav;
  return (
    <nav className="sitenav" aria-label={words.label}>
      <Link href={localePath(locale, '/')}>{words.home}</Link>
      <Link href={localePath(locale, '/archive')}>{words.archive}</Link>
      <Link href={localePath(locale, '/search')}>{words.search}</Link>
      <a href={localePath(locale, '/rss.xml')}>RSS</a>
      {/*
        ⭐ #233, A4. Light, dark, or follow the system — and "follow the system" is the
        default, so the control has to be able to get back to it.
      */}
      <ThemeChoice locale={locale} />
    </nav>
  );
}
