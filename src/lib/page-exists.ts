import type { Db } from '@/db/client';
import { getCategoryPage, listPublicCategories } from '@/db/queries/categories';
import { getFolderPage, listPublicFolders } from '@/db/queries/folders';
import { getPublishedPost, hasPosts } from '@/db/queries/posts';
import { getTagPage, listPublicTags } from '@/db/queries/tags';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import { taxonomySlug } from './taxonomy-slug';

/**
 * ⭐ #275. Whether a public address has a page, asked by the proxy BEFORE Next renders.
 *
 * Next answers a `notFound()` thrown while a page renders with an empty body that only
 * JavaScript fills. Known beforehand, the reader gets a 404 page that is real HTML.
 *
 * ⛔ The page's own queries, never a rule of its own: a test asks both the same question.
 * ⚠️ An English address it does not know is `true`: the page decides, as it did before.
 */
export function pageExists(db: Db, pathname: string): boolean {
  const translated = pathname === '/zh' || pathname.startsWith('/zh/');
  const locale = translated ? 'zh' : DEFAULT_LOCALE;
  const path = (translated ? pathname.slice(3) : pathname).replace(/\/+$/, '') || '/';

  const [, section, raw, ...rest] = path.split('/');
  if (rest.length > 0) return !translated;
  if (raw === undefined) {
    if (section === 'tags') return listPublicTags(db, locale).length > 0;
    if (section === 'categories') return listPublicCategories(db, locale).length > 0;
    if (section === 'folders') return listPublicFolders(db, locale).length > 0;
    if (!translated) return true;
    // The feeds are not pages: they answer for themselves.
    if (section === 'rss.xml' || section === 'atom.xml') return true;
    return ['', 'archive', 'search'].includes(section!) && hasPosts(db, locale);
  }

  let slug = raw;
  try {
    slug = decodeURIComponent(raw);
  } catch {
    // As the pages do: an address that cannot be decoded is looked up as it is.
  }
  if (section === 'posts') return getPublishedPost(db, slug, locale) !== null;
  const find = { tags: getTagPage, categories: getCategoryPage, folders: getFolderPage }[section!];
  if (!find) return !translated;
  const canonical = taxonomySlug(slug);
  // Another spelling of a slug is redirected by the page, whether or not it leads anywhere.
  return canonical !== null && (canonical !== slug || find(db, canonical, locale) !== null);
}
