import { HTML_LANG, otherLocale, WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { localePath } from '@/publish/surfaces';

/**
 * ⭐ #348. The same page in the other language. ⛔ Only when there IS one: the caller asks,
 * and a link here to a 404 would be the site advertising what I have not read yet.
 *
 * ⚠️ An `<a>`, not a `<Link>`: a full load, so `<html lang>` is the new page's from the start.
 * And never a redirect by the browser's language — the edge would keep one reader's answer
 * for everybody.
 */
export function OtherLanguage({ locale, path, exists }: { locale: Locale; path: string; exists: boolean }) {
  if (!exists) return null;
  const other = otherLocale(locale);
  return (
    <p className="otherlang">
      <a href={localePath(other, path)} hrefLang={HTML_LANG[other]} lang={HTML_LANG[other]}>
        {WORDS[other].itself}
      </a>
    </p>
  );
}
