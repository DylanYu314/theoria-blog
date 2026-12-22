import { translationProgress } from './translations';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { compareTitles } from '@/lib/post-sort';
import type { Db } from '@/db/client';
import { posts, postTranslations } from '@/db/schema';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import type { TocEntry } from '@/render/publish';
import type { PostStatus } from '@/db/queries/publish';
import { matchExpressions } from '@/search/query';
import { readable } from './readable';

/**
 * ⛔ EVERY query here filters on status = 'published'.
 *
 * That is the whole security model of the public side. A draft is not hidden by
 * the page choosing not to render it - it is never returned in the first place,
 * so a page that forgot to check still cannot leak one.
 *
 * ⚠️ And the route must 404 rather than 403 on a draft. A 403 confirms the slug
 * exists, which tells a stranger the title of something I have not published.
 */

export interface PublicPost {
  id: string;
  slug: string;
  locale: string;
  title: string;
  summary: string | null;
  html: string;
  plainText: string;
  toc: TocEntry[];
  wordCount: number;
  readingSeconds: number;
  publishedAt: number | null;
  /** ⚠️ For JSON-LD's dateModified (#115) - an edited post is not stale. */
  updatedAt: number;
  /** ⭐ #118. The social card, or null — the og:image, and only ever the current title's. */
  ogImageUrl: string | null;
}

export interface PostListItem {
  slug: string;
  title: string;
  summary: string | null;
  wordCount: number;
  readingSeconds: number;
  publishedAt: number | null;
  /** ⚠️ The sitemap's lastmod (#116) - an edited post must look edited. */
  updatedAt: number;
  pinned: boolean;
}

export function parseToc(value: string | null): TocEntry[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as TocEntry[]) : [];
  } catch {
    // ⚠️ A malformed toc_json costs the page its contents list, not the page.
    return [];
  }
}

/** ⭐ #349. When this language of it last changed: the Chinese is saved without the post. */
const changedAt = (row: { post: { updatedAt: number }; translation: { locale: string; updatedAt: number } }): number =>
  row.translation.locale === DEFAULT_LOCALE ? row.post.updatedAt : row.translation.updatedAt;

export function getPublishedPost(
  db: Db,
  slug: string,
  locale: string = DEFAULT_LOCALE,
): PublicPost | null {
  const row = db
    .select({ post: posts, translation: postTranslations })
    .from(posts)
    .innerJoin(postTranslations, eq(postTranslations.postId, posts.id))
    .where(
      and(
        eq(posts.slug, slug),
        // ⛔ The line that makes a draft, or an unread translation, invisible. Not a
        // filter in the page.
        readable(locale),
      ),
    )
    .get();

  if (!row) return null;

  return {
    id: row.post.id,
    slug: row.post.slug,
    locale: row.translation.locale,
    title: row.translation.title,
    summary: row.translation.summary,
    html: row.translation.html,
    plainText: row.translation.plainText,
    toc: parseToc(row.translation.tocJson),
    wordCount: row.translation.wordCount,
    readingSeconds: row.translation.readingSeconds,
    publishedAt: row.post.publishedAt,
    updatedAt: changedAt(row),
    ogImageUrl: locale === DEFAULT_LOCALE ? row.post.ogImageUrl : row.translation.ogImageUrl,
  };
}

/** ⭐ #348. Whether a reader has anything to read in this language: whether its pages exist. */
export function hasPosts(db: Db, locale: string): boolean {
  return db.select({ id: posts.id }).from(posts).innerJoin(postTranslations, eq(postTranslations.postId, posts.id)).where(readable(locale)).limit(1).get() !== undefined;
}

export function listPublishedPosts(db: Db, locale: string = DEFAULT_LOCALE): PostListItem[] {
  const rows = db
    .select({ post: posts, translation: postTranslations })
    .from(posts)
    .innerJoin(postTranslations, eq(postTranslations.postId, posts.id))
    .where(readable(locale))
    .orderBy(desc(posts.pinned), desc(posts.publishedAt))
    .all();

  return rows.map((row) => ({
    slug: row.post.slug,
    title: row.translation.title,
    summary: row.translation.summary,
    wordCount: row.translation.wordCount,
    readingSeconds: row.translation.readingSeconds,
    publishedAt: row.post.publishedAt,
    updatedAt: changedAt(row),
    pinned: row.post.pinned,
  }));
}

/**
 * ⭐ #244. Every published post, by date — NOT pinned-first. An archive is a
 * record of when things happened, the reasoning the feed below writes down.
 */
export function listArchive(db: Db, locale: string = DEFAULT_LOCALE): PostListItem[] {
  return listPublishedPosts(db, locale).sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0));
}

// ---------------------------------------------------------------------------
/**
 * Published posts WITH their rendered HTML, newest first, for the feeds (#119).
 *
 * ⛔ A separate query from listPublishedPosts on purpose. The home page renders
 * a list of titles and must not load every post's full HTML to do it.
 *
 * ⚠️ FEED_LIMIT exists because a feed carrying 500 posts' bodies is a several-
 * megabyte response generated on every crawl. Readers only ever show the recent
 * ones.
 */
export const FEED_LIMIT = 20;

export function listPostsForFeed(
  db: Db,
  locale: string = DEFAULT_LOCALE,
  limit: number = FEED_LIMIT,
): (PostListItem & { html: string })[] {
  const rows = db
    .select({ post: posts, translation: postTranslations })
    .from(posts)
    .innerJoin(postTranslations, eq(postTranslations.postId, posts.id))
    // ⛔ Published only. A draft in a feed is a draft published to every
    // subscriber, and unlike a web page it cannot be taken back.
    .where(readable(locale))
    // ⚠️ Not pinned-first like the home page: a feed is chronological, and a
    // pinned old post arriving at the top of someone's reader is wrong.
    .orderBy(desc(posts.publishedAt))
    .limit(limit)
    .all();

  return rows.map((row) => ({
    slug: row.post.slug,
    title: row.translation.title,
    summary: row.translation.summary,
    wordCount: row.translation.wordCount,
    readingSeconds: row.translation.readingSeconds,
    publishedAt: row.post.publishedAt,
    updatedAt: changedAt(row),
    pinned: row.post.pinned,
    html: row.translation.html,
  }));
}

export interface PostNeighbours {
  /** The post published just BEFORE this one, or null at the oldest. */
  previous: { slug: string; title: string } | null;
  /** The post published just AFTER this one, or null at the newest. */
  next: { slug: string; title: string } | null;
}

/**
 * The previous and next published posts around one slug (#114).
 *
 * ⛔ Ordered by `published_at`, NOT `updated_at`. published_at is set once on
 * first publish and never moved - see savePost - so fixing a typo in an old post
 * does not shuffle it to the front of the reading order. updated_at would.
 *
 * ⚠️ Published only. A draft, a scheduled post or an archived one sitting
 * between two published posts must be stepped OVER, not linked to: a prev/next
 * link to a draft is a 404 handed to a reader mid-article.
 *
 * ⭐ Ties broken by id. Two posts published in the same second is unlikely and
 * would otherwise make the order non-deterministic - which shows up as prev and
 * next disagreeing about which came first, on some requests only.
 */
export function getNeighbours(
  db: Db,
  slug: string,
  locale: string = DEFAULT_LOCALE,
): PostNeighbours {
  const ordered = db
    .select({ slug: posts.slug, title: postTranslations.title, publishedAt: posts.publishedAt, id: posts.id })
    .from(posts)
    .innerJoin(postTranslations, eq(postTranslations.postId, posts.id))
    .where(readable(locale))
    .orderBy(desc(posts.publishedAt), desc(posts.id))
    .all();

  const index = ordered.findIndex((row) => row.slug === slug);
  if (index === -1) return { previous: null, next: null };

  // The list is newest-first, so the NEXT post to read is the one ABOVE.
  const next = ordered[index - 1] ?? null;
  const previous = ordered[index + 1] ?? null;

  const pick = (row: (typeof ordered)[number] | null) =>
    row ? { slug: row.slug, title: row.title } : null;

  return { previous: pick(previous), next: pick(next) };
}

// The admin side: every status, because a post I cannot see is a post I cannot
// get back to
// ---------------------------------------------------------------------------

/**
 * ⛔ Deliberately NOT filtered by status, which is the opposite of every query
 * above and the whole point of issue #66.
 *
 * `savePost()` could always update a post and drafts were always stored
 * correctly — there was simply no page that listed them, so a draft was saved,
 * replicated to R2, and invisible. A unit test cannot see a missing path.
 */
export interface AdminPostListItem {
  id: string;
  slug: string;
  status: PostStatus;
  title: string;
  summary: string | null;
  wordCount: number;
  publishedAt: number | null;
  /**
   * ⛔ The one fact that matters about a scheduled post. It was missing from
   * this interface entirely, so the list could not have shown when a scheduled
   * post goes live even if it had wanted to - issue #83.
   */
  scheduledFor: number | null;
  updatedAt: number;
  createdAt: number;
  /** ⭐ #320. Set while it is in Trash. */
  trashedAt: number | null;
}

export function listAllPosts(db: Db, locale: string = DEFAULT_LOCALE): AdminPostListItem[] {
  return db
    .select({ post: posts, translation: postTranslations })
    .from(posts)
    .innerJoin(postTranslations, eq(postTranslations.postId, posts.id))
    .where(eq(postTranslations.locale, locale))
    // ⚠️ By updatedAt, not publishedAt - a draft has no publishedAt, and
    // ordering by it would sort every draft to the same place regardless of
    // when I last touched it.
    .orderBy(desc(posts.updatedAt))
    .all()
    .map((row) => ({
      id: row.post.id,
      slug: row.post.slug,
      status: row.post.status,
      title: row.translation.title,
      summary: row.translation.summary,
      wordCount: row.translation.wordCount,
      publishedAt: row.post.publishedAt,
      scheduledFor: row.post.scheduledFor,
      updatedAt: row.post.updatedAt,
      createdAt: row.post.createdAt,
      trashedAt: row.post.trashedAt,
    }));
}

export interface PostForEdit {
  id: string;
  slug: string;
  status: PostStatus;
  /** ⭐ #212. Carried so reopening a post shows its real pin state, not `false`. */
  pinned: boolean;
  title: string;
  summary: string | null;
  /** The editor's document, as stored. Parsed by the caller. */
  docJson: string;
  /** ⭐ #302. Unix seconds of the last save, so a local copy can say it is older. */
  updatedAt: number;
  /** ⭐ #318. */
  scheduledFor: number | null;
}

/** Any status. This is how a draft gets opened again. */
export function getPostForEdit(
  db: Db,
  id: string,
  locale: string = DEFAULT_LOCALE,
): PostForEdit | null {
  const row = db
    .select({ post: posts, translation: postTranslations })
    .from(posts)
    .innerJoin(postTranslations, eq(postTranslations.postId, posts.id))
    .where(and(eq(posts.id, id), eq(postTranslations.locale, locale)))
    .get();

  if (!row) return null;

  return {
    id: row.post.id,
    slug: row.post.slug,
    status: row.post.status,
    pinned: row.post.pinned,
    title: row.translation.title,
    summary: row.translation.summary,
    docJson: row.translation.docJson,
    updatedAt: row.post.updatedAt,
    scheduledFor: row.post.scheduledFor,
  };
}

// ---------------------------------------------------------------------------
// The admin list: filtering and search (issue #82)
// ---------------------------------------------------------------------------

/** 'all' means everything EXCEPT archived - archiving is how I get something
 *  out of the way, and a default view that keeps showing it does not. */
/** ⭐ #320. `trash` is not a status — a trashed post is a draft with `trashed_at` set. */
export type AdminStatusFilter = 'all' | PostStatus | 'trash';

export const ADMIN_STATUS_FILTERS: AdminStatusFilter[] = [
  'all',
  'draft',
  'published',
  'scheduled',
  'private',
  'archived',
  'trash',
];

/** ⭐ #306. Dates are newest first; a title is A to Z. */
export type AdminSort = 'updated' | 'created' | 'published' | 'title';
export const ADMIN_SORTS: AdminSort[] = ['updated', 'created', 'published', 'title'];

const ADMIN_ORDER: Record<AdminSort, (a: AdminPostListItem, b: AdminPostListItem) => number> = {
  updated: (a, b) => b.updatedAt - a.updatedAt,
  created: (a, b) => b.createdAt - a.createdAt,
  // ⚠️ A post that was never published has no date, so it goes last and not first.
  published: (a, b) => (b.publishedAt ?? -1) - (a.publishedAt ?? -1),
  title: (a, b) => compareTitles(a.title, b.title),
};

/** ⭐ #306. The ids in every one of the category, tag and folder asked for; null for no filter. */
function idsIn(db: Db, by: { category?: string; tag?: string; folder?: string }): Set<string> | null {
  const parts = [
    by.category && sql`SELECT p.id FROM posts p JOIN categories c ON c.id = p.category_id WHERE c.slug = ${by.category}`,
    by.tag && sql`SELECT pt.post_id AS id FROM post_tags pt JOIN tags t ON t.id = pt.tag_id WHERE t.slug = ${by.tag}`,
    by.folder && sql`SELECT fp.post_id AS id FROM folder_posts fp JOIN folders f ON f.id = fp.folder_id WHERE f.slug = ${by.folder}`,
  ].filter((part) => !!part);
  if (parts.length === 0) return null;
  return new Set(db.all<{ id: string }>(sql`SELECT id FROM (${sql.join(parts, sql` INTERSECT `)})`).map((row) => row.id));
}

/** ⭐ #347. How its Chinese stands. `behind` is live, with the English saved again since. */
export const CHINESE_FILTERS = ['none', 'waiting', 'live', 'behind'] as const;
export type ChineseFilter = (typeof CHINESE_FILTERS)[number];

export type AdminCounts = Record<AdminStatusFilter, number>;

export interface AdminListResult {
  items: AdminPostListItem[];
  /** ⭐ Counts are of the WHOLE corpus, never of the filtered view - they are
   *  how I decide which filter to click, so they must not move when I click. */
  counts: AdminCounts;
  /** True when a search was asked for but nothing usable survived sanitising. */
  queryUnusable: boolean;
}

function adminCounts(db: Db): AdminCounts {
  // ⛔ #320. Trashed posts count ONLY under Trash: a draft in the bin is not a draft I am writing.
  const rows = db.all<{ status: PostStatus; c: number }>(
    sql`SELECT status, count(*) AS c FROM posts WHERE trashed_at IS NULL GROUP BY status`,
  );
  const trash = db.all<{ c: number }>(sql`SELECT count(*) AS c FROM posts WHERE trashed_at IS NOT NULL`)[0]?.c ?? 0;
  const counts: AdminCounts = { all: 0, draft: 0, published: 0, scheduled: 0, private: 0, archived: 0, trash };
  for (const row of rows) {
    counts[row.status] = row.c;
    // ⛔ 'all' deliberately excludes archived, so the numbers agree with what
    // clicking "All" actually shows.
    if (row.status !== 'archived') counts.all += row.c;
  }
  return counts;
}

/**
 * Post ids matching a search, best first.
 *
 * ⭐ Both indexes, unioned and deduped, keeping the better rank - §2.5. Neither
 * can answer for the other, and a mixed query needs both.
 *
 * ⚠️ bm25 returns a NEGATIVE score in FTS5, and more negative is a better
 * match, so the ordering is ascending. Getting that backwards would put the
 * worst result first and still look like it was ranking.
 */
function searchPostIds(db: Db, raw: string, locale: string): string[] | null {
  const { latin, cjk } = matchExpressions(raw);
  if (latin === null && cjk === null) return null;

  const best = new Map<string, number>();
  const absorb = (rows: { post_id: string; rank: number }[]) => {
    for (const row of rows) {
      const current = best.get(row.post_id);
      if (current === undefined || row.rank < current) best.set(row.post_id, row.rank);
    }
  };

  if (latin !== null) {
    absorb(
      db.all<{ post_id: string; rank: number }>(sql`
        SELECT post_id, bm25(post_search, 10.0, 4.0, 1.0) AS rank
        FROM post_search
        WHERE post_search MATCH ${latin} AND locale = ${locale}
      `),
    );
  }

  if (cjk !== null) {
    absorb(
      db.all<{ post_id: string; rank: number }>(sql`
        SELECT post_id, bm25(post_search_cjk, 10.0, 4.0, 1.0) AS rank
        FROM post_search_cjk
        WHERE post_search_cjk MATCH ${cjk} AND locale = ${locale}
      `),
    );
  }

  return [...best.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);
}

/**
 * ⭐ #216. The VISITOR's search. The FTS5 machinery has existed since #3 and both
 * tokenizers since #9, reachable only from /admin — a mechanism with no way in, which
 * is the fifth of those this project has found and the second in one day (#212).
 *
 * ⛔ ITS OWN QUERY, not listAdminPosts with a filter bolted on. The comment at the top
 * of this file is the whole security model of the public side: every query here filters
 * on status = 'published', so a page that forgot to check still cannot leak a draft.
 * Reusing the admin list and subtracting would invert that — the filter would live in
 * the caller, and the next caller would not have it.
 *
 * ⚠️ Relevance order, never date and never pinned-first. Finding the post you
 * half-remember is the job; #212's pinned sort is about the home page's front door and
 * would put an unrelated post above the thing you searched for.
 */
export interface PublicSearchResult {
  items: PostListItem[];
  /** ⚠️ True when the query had nothing either index could use — not "no matches". */
  queryUnusable: boolean;
}

/**
 * ⛔ A cap, because this is the first UNAUTHENTICATED path into FTS5. The in-app rate
 * limiter only covers /api/auth/*, and Cloudflare's rule is 10 requests / 10 seconds
 * zone-wide — which stops a burst and nothing else. A hundred characters is far more
 * than any real search and bounds what the tokenizer is handed.
 *
 * ⚠️ Nothing logs a rejected query, so a slow probe is invisible. That is already true
 * of the rate limiter and is recorded in monitoring.md.
 */
export const MAX_PUBLIC_SEARCH_LENGTH = 100;

/**
 * ⛔ THE CAP HAS NO OBSERVABLE EFFECT ON RESULTS, and that is worth writing down
 * because I tried twice to test it through them and both attempts passed for the wrong
 * reason.
 *
 * `sanitizeFtsQuery` ANDs every token, so a query containing one junk token matches
 * nothing whether or not the tail was trimmed. Truncating changes the string handed to
 * FTS5 and does not change the answer. It is a RESOURCE bound — what the tokenizer is
 * asked to chew — not a behavioural one.
 *
 * ⭐ So it is exported and asserted directly, where it is actually observable, rather
 * than through a search whose emptiness has another cause. And the page uses this
 * rather than its own `.slice()`, so there is one bound and not two.
 */
export function boundSearchQuery(raw: string): string {
  return raw.trim().slice(0, MAX_PUBLIC_SEARCH_LENGTH);
}

export function searchPublishedPosts(
  db: Db,
  query: string,
  locale: string = DEFAULT_LOCALE,
): PublicSearchResult {
  const raw = boundSearchQuery(query);
  if (raw === '') return { items: [], queryUnusable: false };

  const matchOrder = searchPostIds(db, raw, locale);
  // ⚠️ Nothing usable in the query is a different answer from nothing matching it, and
  // the page says different things for the two.
  if (matchOrder === null) return { items: [], queryUnusable: true };
  if (matchOrder.length === 0) return { items: [], queryUnusable: false };

  /**
   * ⛔ `readable(locale)` is right here, in the query, where a reviewer
   * reads it — and it is ANDed with the match set rather than applied after. A draft
   * whose body matches must not come back at all.
   */
  const rows = db
    .select({ id: posts.id, post: posts, translation: postTranslations })
    .from(posts)
    .innerJoin(postTranslations, eq(postTranslations.postId, posts.id))
    .where(
      and(
        readable(locale),
        inArray(posts.id, matchOrder),
      ),
    )
    .all();

  const rank = new Map(matchOrder.map((id, index) => [id, index]));

  return {
    queryUnusable: false,
    items: rows
      .sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
      .map((row) => ({
        slug: row.post.slug,
        title: row.translation.title,
        summary: row.translation.summary,
        wordCount: row.translation.wordCount,
        readingSeconds: row.translation.readingSeconds,
        publishedAt: row.post.publishedAt,
        updatedAt: row.post.updatedAt,
        pinned: row.post.pinned,
      })),
  };
}

/**
 * The admin list, filtered by status and optionally by a search.
 *
 * ⛔ No pagination, deliberately. Every title stays in the DOM, so browser find
 * still works across the whole corpus - which is how I found posts before this
 * existed, and adding pagination would have removed it while looking like an
 * improvement. Issue #82.
 */
export function listAdminPosts(
  db: Db,
  options: {
    status?: AdminStatusFilter;
    query?: string;
    locale?: string;
    category?: string;
    tag?: string;
    folder?: string;
    chinese?: ChineseFilter;
    /** Absent: most recently edited, or best match first when searching. */
    sort?: AdminSort;
  } = {},
): AdminListResult {
  const status = options.status ?? 'all';
  const locale = options.locale ?? DEFAULT_LOCALE;
  const raw = (options.query ?? '').trim();

  const counts = adminCounts(db);

  let matchOrder: string[] | null = null;
  if (raw !== '') {
    matchOrder = searchPostIds(db, raw, locale);
    if (matchOrder === null) return { items: [], counts, queryUnusable: true };
    if (matchOrder.length === 0) return { items: [], counts, queryUnusable: false };
  }

  const within = idsIn(db, options);
  const chinese = options.chinese;
  const progress = chinese ? translationProgress(db, 'zh') : null;
  const matchesChinese = (post: AdminPostListItem) => {
    const its = progress?.get(post.id);
    // ⚠️ Only a published post can be translated, so only one can be missing it.
    if (chinese === 'none') return !its && post.status === 'published';
    return chinese === 'behind' ? its?.state === 'live' && its.behind > 0 : its?.state === chinese;
  };
  const all = listAllPosts(db, locale).filter((p) => (within === null || within.has(p.id)) && (!chinese || matchesChinese(p)));
  if (options.sort) all.sort(ADMIN_ORDER[options.sort]);

  const byStatus =
    status === 'trash'
      ? all.filter((p) => p.trashedAt !== null)
      : all
          .filter((p) => p.trashedAt === null)
          .filter((p) => (status === 'all' ? p.status !== 'archived' : p.status === status));

  if (matchOrder === null) return { items: byStatus, counts, queryUnusable: false };

  // ⭐ Search results keep RELEVANCE order, not date order. Finding the post I
  // half-remember is the job; "most recently edited" is what I already had.
  const rank = new Map(matchOrder.map((id, i) => [id, i]));
  const items = byStatus.filter((p) => rank.has(p.id));
  // ⭐ #306. Unless I asked for an order, in which case that is the one.
  if (!options.sort) items.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);

  return { items, counts, queryUnusable: false };
}
