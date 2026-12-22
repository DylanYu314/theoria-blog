import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/db/client';
import { requireAdmin, NotAuthorisedError } from '@/auth/requireAdmin';
import { ADMIN_SORTS, ADMIN_STATUS_FILTERS, CHINESE_FILTERS, listAdminPosts } from '@/db/queries/posts';
import type { AdminSort, AdminStatusFilter } from '@/db/queries/posts';
import { translationProgress } from '@/db/queries/translations';
import { TARGET_LOCALE } from '@/translate/translator';
import { categoriesForPosts, listCategorySuggestions } from '@/db/queries/categories';
import { listTagSuggestions, tagsForPosts } from '@/db/queries/tags';
import { listAdminFolders } from '@/db/queries/folders';
import { BulkEdit } from '@/admin/BulkEdit';
import { PostRowActions } from '@/admin/PostRowActions';
import { FILTER_LABELS } from '@/admin/filterLabels';
import { chineseLine, formatAdminDate, postMetaLine } from '@/admin/postMeta';

export const dynamic = 'force-dynamic';

/**
 * ⛔ Every post, whatever its status. Issue #66.
 *
 * ⭐ Filtered and searchable since #82. At 52 posts this page was 6.7 screens
 * of undifferentiated list, which is the problem #66 solved returning in a
 * different form.
 *
 * ⛔ NO PAGINATION, deliberately. Browser find works across the whole corpus
 * today precisely because every title is in the DOM, and it was the only way to
 * find a post before this existed. Paginating would have removed it while
 * looking like an improvement.
 */

/** ⛔ The labels live in their own module so a test can read them - #99. */
const LABELS = FILTER_LABELS;

/** ⛔ Never trust the URL. Anything unrecognised falls back to the default. */
function parseStatus(raw: string | string[] | undefined): AdminStatusFilter {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return ADMIN_STATUS_FILTERS.includes(value as AdminStatusFilter)
    ? (value as AdminStatusFilter)
    : 'all';
}

function parseQuery(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return (value ?? '').slice(0, 200);
}

/** ⭐ #306. '' is the default: most recently edited, or best match first when searching. */
function parseSort(raw: string | string[] | undefined): AdminSort | '' {
  return ADMIN_SORTS.find((sort) => sort === raw) ?? '';
}

/** ⭐ #347. */
const CHINESE_OPTIONS = [
  { slug: 'none', name: 'Published, no Chinese' },
  { slug: 'waiting', name: 'Chinese waiting for me' },
  { slug: 'live', name: 'Chinese live' },
  { slug: 'behind', name: 'Chinese live but behind' },
];

const SORT_LABELS: Record<AdminSort, string> = {
  updated: 'Last edited',
  created: 'Newest written',
  published: 'Newest published',
  title: 'Title, A to Z',
};

export default async function PostsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof NotAuthorisedError) notFound();
    throw error;
  }

  const params = await searchParams;
  const status = parseStatus(params.status);
  const query = parseQuery(params.q);

  const sort = parseSort(params.sort);
  // ⚠️ Slugs, bounded like the search. One that names nothing lists nothing, and says so.
  const chinese = CHINESE_FILTERS.find((option) => option === params.chinese);
  const within = { category: parseQuery(params.category), tag: parseQuery(params.tag), folder: parseQuery(params.folder), chinese: chinese ?? '' };

  const { items, counts, queryUnusable } = listAdminPosts(db(), { status, query, ...within, chinese, sort: sort || undefined });
  const ids = items.map((post) => post.id);
  const chineseOf = translationProgress(db(), TARGET_LOCALE);
  const categoryOf = categoriesForPosts(db(), ids);
  const tagsOf = tagsForPosts(db(), ids);

  const categories = listCategorySuggestions(db());
  const tags = listTagSuggestions(db());
  const folders = listAdminFolders(db());
  const pickers = [
    { name: 'category', label: 'Category', any: 'Any category', options: categories },
    { name: 'tag', label: 'Tag', any: 'Any tag', options: tags },
    { name: 'folder', label: 'Folder', any: 'Any folder', options: folders },
    { name: 'chinese', label: 'Chinese', any: 'Chinese or not', options: CHINESE_OPTIONS },
  ] as const;
  const narrowed = pickers.filter((picker) => within[picker.name] !== '');

  /** ⛔ Every link keeps the rest of the view: changing one thing must not undo the others. */
  const hrefFor = (next: AdminStatusFilter, keep: 'everything' | 'status only' = 'everything') => {
    const search = new URLSearchParams();
    if (next !== 'all') search.set('status', next);
    if (keep === 'everything') {
      for (const [key, value] of Object.entries({ q: query, ...within, sort })) if (value) search.set(key, value);
    }
    const qs = search.toString();
    return qs ? `/admin/posts?${qs}` : '/admin/posts';
  };

  const searching = query.trim() !== '';

  return (
    <main className="wide">
      <h1>Posts</h1>
      <p className="lede">
        {counts.all + counts.archived === 0 ? (
          <>Nothing written yet. </>
        ) : null}
        <Link href="/admin/posts/new">Write a new one</Link>.
      </p>

      <nav className="filters" aria-label="Filter by status">
        {ADMIN_STATUS_FILTERS.map((option) => (
          <Link
            key={option}
            href={hrefFor(option)}
            aria-current={option === status ? 'page' : undefined}
            className={option === status ? 'on' : undefined}
          >
            {LABELS[option]} <span className="count">{counts[option]}</span>
          </Link>
        ))}
      </nav>

      {/*
        ⚠️ A plain GET form. The filter and the search end up in the URL, so a
        filtered list is a link I can keep - and it works with no JavaScript,
        which the rest of this page does not depend on either.
      */}
      <form className="searchbar" method="get" action="/admin/posts">
        {status !== 'all' && <input type="hidden" name="status" value={status} />}
        <label htmlFor="q" className="visually-hidden">
          Search posts
        </label>
        <input
          key={query}
          type="search"
          id="q"
          name="q"
          defaultValue={query}
          placeholder="Search titles, slugs and text…"
        />
        <button type="submit">Search</button>
        {/* ⭐ #306. ⚠️ `key`, or a <select> keeps the last choice after a link changes the url. */}
        <div className="pickers">
          {pickers.map(({ name, label, any, options }) => (
            <select key={`${name}:${within[name]}`} name={name} aria-label={label} defaultValue={within[name]}>
              <option value="">{any}</option>
              {within[name] && !options.some((option) => option.slug === within[name]) && (
                <option value={within[name]}>{within[name]}</option>
              )}
              {options.map((option) => (
                <option key={option.slug} value={option.slug}>
                  {option.name}
                </option>
              ))}
            </select>
          ))}
          <select key={`sort:${sort}`} name="sort" aria-label="Sort by" defaultValue={sort}>
            <option value="">{searching ? 'Best match' : 'Last edited'}</option>
            {ADMIN_SORTS.filter((option) => searching || option !== 'updated').map((option) => (
              <option key={option} value={option}>
                {SORT_LABELS[option]}
              </option>
            ))}
          </select>
          <button type="submit" className="secondary">
            Apply
          </button>
          {(searching || narrowed.length > 0 || sort) && <Link href={hrefFor(status, 'status only')}>Clear</Link>}
        </div>
      </form>

      <p className="resultline">
        {queryUnusable
          ? 'That search had nothing to look for in it.'
          : searching
            ? `${items.length} ${items.length === 1 ? 'post' : 'posts'} matching “${query}”${
                status === 'all' ? '' : ` in ${LABELS[status]}`
              }.`
            : `${items.length} ${items.length === 1 ? 'post' : 'posts'}${
                status === 'all' ? ', archived excluded' : ` in ${LABELS[status]}`
              }.`}
        {narrowed.map(({ name, label, options }) => (
          <span key={name}>
            {' '}
            {label}: {options.find((option) => option.slug === within[name])?.name ?? within[name]}.
          </span>
        ))}
      </p>

      {items.length > 0 && (
        // ⚠️ `key`: another view starts with nothing ticked, so a tick can never belong to
        // a post that is no longer on screen.
        <BulkEdit key={hrefFor(status)} categories={categories} tags={tags} folders={folders}>
          <ul className="postlist">
            {items.map((post) => (
              <li key={post.id}>
                <div className="row">
                  {/*
                    ⚠️ The status is first and is a badge, not a word in a
                    sentence. "I saved a draft and cannot find it" is the failure
                    this page exists for, so draft has to be the thing the eye
                    lands on.
                  */}
                  <input type="checkbox" name="post" value={post.id} aria-label={`Select “${post.title}”`} />
                  <span className={`badge ${post.status}`}>{post.status}</span>
                  <strong>{post.title}</strong>
                </div>
                <div className="meta">
                  {postMetaLine(post)}
                  {/* ⚠️ Only when it is what the list is sorted by; every row has enough dates. */}
                  {sort === 'created' && ` · written ${formatAdminDate(post.createdAt)}`}
                </div>
                {chineseOf.has(post.id) && (
                  <div className="meta">
                    <Link href={`/admin/posts/${post.id}/translation`}>{chineseLine(chineseOf.get(post.id)!)}</Link>
                  </div>
                )}
                {(categoryOf.has(post.id) || tagsOf.has(post.id)) && (
                  <div className="meta taxonomy">
                    {[categoryOf.get(post.id), tagsOf.get(post.id)?.map((tag) => `#${tag.name}`).join(' ')].filter(Boolean).join(' · ')}
                  </div>
                )}
                <PostRowActions id={post.id} slug={post.slug} status={post.status} trashed={post.trashedAt !== null} />
              </li>
            ))}
          </ul>
        </BulkEdit>
      )}
    </main>
  );
}
