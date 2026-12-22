import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { Db } from '@/db/client';
import { folderPosts, folders, folderTranslations, posts, postTranslations } from '@/db/schema';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import { taxonomyName, taxonomySlug } from '@/lib/taxonomy-slug';
import type { TagRef } from '@/lib/taxonomy-slug';
import type { PostStatus } from './publish';
import type { PostListItem } from './posts';
import { readable } from './readable';

/**
 * ⭐ #218, ADR-0004 D3. A folder is an ordered list I build, and a post can be in
 * several at different positions.
 *
 * ⛔ THE ORDER IS THE WHOLE FEATURE. Every public read here sorts by `position`
 * and never by a date, and the tests add posts out of date order so a query
 * that secretly sorted by date would fail them.
 *
 * ⛔ The public reads filter `status = 'published'` (D7). A draft in a folder is
 * not a gap in the numbering, not a title, not a position — the reader's list is
 * renumbered over the published posts only.
 */

export const MAX_FOLDER_POSTS = 200;
export const MAX_FOLDER_NAME_LENGTH = 80;
export const MAX_FOLDER_DESCRIPTION_LENGTH = 500;

/** ⭐ #348. In the language asked for, else the English one I wrote, and only then the slug. */
const nameOf = sql<string>`coalesce(${folderTranslations.name}, (SELECT mine.name FROM folder_translations mine WHERE mine.folder_id = ${folders.id} AND mine.locale = ${DEFAULT_LOCALE}), ${folders.slug})`;

const descriptionOf = sql<string | null>`coalesce(${folderTranslations.description}, (SELECT mine.description FROM folder_translations mine WHERE mine.folder_id = ${folders.id} AND mine.locale = ${DEFAULT_LOCALE}))`;

function translationJoin(locale: string) {
  return and(eq(folderTranslations.folderId, folders.id), eq(folderTranslations.locale, locale));
}

export type FolderRef = TagRef;

// ---------------------------------------------------------------------------
// Writing — the admin side
// ---------------------------------------------------------------------------

export type CreateFolderResult = { ok: true; id: string; slug: string } | { ok: false; error: string };

/**
 * ⭐ The slug is made ONCE, here, and never moves: a folder's url is public the
 * moment it has a published post, and ADR-0004 D4 has no redirects. The NAME can
 * change later; the url cannot.
 */
export function createFolder(
  db: Db,
  input: { name: string; locale?: string },
): CreateFolderResult {
  const name = taxonomyName(input.name);
  if (name.length > MAX_FOLDER_NAME_LENGTH) {
    return { ok: false, error: `a folder name is at most ${MAX_FOLDER_NAME_LENGTH} characters` };
  }
  const slug = taxonomySlug(name);
  if (!slug) return { ok: false, error: `“${input.name}” has no letters or digits, so it cannot be a folder` };

  const existing = db.select({ id: folders.id }).from(folders).where(eq(folders.slug, slug)).get();
  if (existing) return { ok: false, error: `there is already a folder at /folders/${slug}` };

  const id = ulid();
  db.transaction((tx) => {
    tx.insert(folders).values({ id, slug }).run();
    tx.insert(folderTranslations).values({ folderId: id, locale: input.locale ?? DEFAULT_LOCALE, name }).run();
  });
  return { ok: true, id, slug };
}

export interface FolderSaveInput {
  id: string;
  name: string;
  description: string;
  /** The folder's posts, IN ORDER. The whole list, every time. */
  postIds: string[];
  locale?: string;
  now?: number;
}

/**
 * ⭐ What a save changed that a reader can see, so the caller can purge it.
 *
 * `changedPostSlugs` is the PUBLISHED posts whose own page now reads differently:
 * the ones added or removed (their page lists the folders they are in), or every
 * published member when the name changed (their page shows it).
 */
export interface FolderSaveOutcome {
  slug: string;
  changedPostSlugs: string[];
}

export type FolderSaveResult = ({ ok: true } & FolderSaveOutcome) | { ok: false; error: string };

/**
 * ⛔ REWRITES THE WHOLE ORDER in one transaction: delete every row, insert the
 * list as given, positions 0..n-1. "Inserting in the middle" is then just a
 * different list — no gaps to compact, no fractional positions, nothing for a
 * unique index to collide with half way through.
 */
export function saveFolder(db: Db, input: FolderSaveInput): FolderSaveResult {
  const locale = input.locale ?? DEFAULT_LOCALE;
  const name = taxonomyName(input.name);
  const description = input.description.trim();
  if (name === '') return { ok: false, error: 'a folder needs a name' };
  if (name.length > MAX_FOLDER_NAME_LENGTH) {
    return { ok: false, error: `a folder name is at most ${MAX_FOLDER_NAME_LENGTH} characters` };
  }
  if (description.length > MAX_FOLDER_DESCRIPTION_LENGTH) {
    return { ok: false, error: `a description is at most ${MAX_FOLDER_DESCRIPTION_LENGTH} characters` };
  }
  const postIds = [...new Set(input.postIds)];
  if (postIds.length > MAX_FOLDER_POSTS) {
    return { ok: false, error: `a folder holds at most ${MAX_FOLDER_POSTS} posts` };
  }

  let result: FolderSaveResult = { ok: false, error: 'no such folder' };

  db.transaction((tx) => {
    const folder = tx
      .select({ id: folders.id, slug: folders.slug, name: folderTranslations.name })
      .from(folders)
      .leftJoin(folderTranslations, translationJoin(locale))
      .where(eq(folders.id, input.id))
      .get();
    if (!folder) return;

    const found = postIds.length
      ? tx.select({ id: posts.id }).from(posts).where(inArray(posts.id, postIds)).all()
      : [];
    if (found.length !== postIds.length) {
      result = { ok: false, error: 'one of those posts no longer exists — reload the page' };
      return;
    }

    const before = new Set(memberIds(tx as unknown as Db, folder.id));
    const after = new Set(postIds);

    tx.delete(folderPosts).where(eq(folderPosts.folderId, folder.id)).run();
    postIds.forEach((postId, position) => {
      tx.insert(folderPosts).values({ folderId: folder.id, postId, position }).run();
    });

    tx.insert(folderTranslations)
      .values({ folderId: folder.id, locale, name, description: description || null })
      .onConflictDoUpdate({
        target: [folderTranslations.folderId, folderTranslations.locale],
        set: { name, description: description || null },
      })
      .run();
    tx.update(folders).set({ updatedAt: input.now ?? Math.floor(Date.now() / 1000) }).where(eq(folders.id, folder.id)).run();

    const renamed = folder.name !== name;
    const touched = renamed
      ? new Set([...before, ...after])
      : new Set([...before, ...after].filter((id) => before.has(id) !== after.has(id)));

    result = {
      ok: true,
      slug: folder.slug,
      changedPostSlugs: publishedSlugs(tx as unknown as Db, [...touched]),
    };
  });

  return result;
}

export interface DeletedFolder {
  slug: string;
  /** ⭐ The published posts that listed it, read BEFORE the cascade removed the rows. */
  memberSlugs: string[];
}

/** ⚠️ The posts stay. Deleting a folder deletes the LIST, never what is in it. */
export function deleteFolder(db: Db, id: string): DeletedFolder | null {
  let result: DeletedFolder | null = null;
  db.transaction((tx) => {
    const folder = tx.select({ slug: folders.slug }).from(folders).where(eq(folders.id, id)).get();
    if (!folder) return;
    const memberSlugs = publishedSlugs(tx as unknown as Db, memberIds(tx as unknown as Db, id));
    tx.delete(folders).where(eq(folders.id, id)).run();
    result = { slug: folder.slug, memberSlugs };
  });
  return result;
}

function memberIds(db: Db, folderId: string): string[] {
  return db
    .select({ id: folderPosts.postId })
    .from(folderPosts)
    .where(eq(folderPosts.folderId, folderId))
    .orderBy(asc(folderPosts.position))
    .all()
    .map((row) => row.id);
}

function publishedSlugs(db: Db, postIds: string[]): string[] {
  if (postIds.length === 0) return [];
  return db
    .select({ slug: posts.slug })
    .from(posts)
    .where(and(inArray(posts.id, postIds), eq(posts.status, 'published')))
    .all()
    .map((row) => row.slug)
    .sort();
}

// ---------------------------------------------------------------------------
// Reading — the admin side, every status
// ---------------------------------------------------------------------------

export interface AdminFolderListItem {
  id: string;
  slug: string;
  name: string;
  postCount: number;
  publishedCount: number;
}

export function listAdminFolders(db: Db, locale: string = DEFAULT_LOCALE): AdminFolderListItem[] {
  return db
    .select({
      id: folders.id,
      slug: folders.slug,
      name: nameOf,
      postCount: sql<number>`count(${posts.id})`,
      publishedCount: sql<number>`coalesce(sum(${posts.status} = 'published'), 0)`,
    })
    .from(folders)
    .leftJoin(folderTranslations, translationJoin(locale))
    .leftJoin(folderPosts, eq(folderPosts.folderId, folders.id))
    .leftJoin(posts, eq(posts.id, folderPosts.postId))
    .groupBy(folders.id)
    .orderBy(asc(nameOf))
    .all();
}

export interface FolderForEdit {
  id: string;
  slug: string;
  name: string;
  description: string;
  posts: { id: string; slug: string; title: string; status: PostStatus }[];
}

export function getFolderForEdit(db: Db, id: string, locale: string = DEFAULT_LOCALE): FolderForEdit | null {
  const folder = db
    .select({ id: folders.id, slug: folders.slug, name: nameOf, description: descriptionOf })
    .from(folders)
    .leftJoin(folderTranslations, translationJoin(locale))
    .where(eq(folders.id, id))
    .get();
  if (!folder) return null;

  const members = db
    .select({ id: posts.id, slug: posts.slug, title: postTranslations.title, status: posts.status })
    .from(folderPosts)
    .innerJoin(posts, eq(posts.id, folderPosts.postId))
    .innerJoin(postTranslations, and(eq(postTranslations.postId, posts.id), eq(postTranslations.locale, locale)))
    .where(eq(folderPosts.folderId, id))
    .orderBy(asc(folderPosts.position))
    .all();

  return { ...folder, description: folder.description ?? '', posts: members };
}

export interface MyPlace {
  name: string;
  position: number;
  total: number;
  previous: { id: string; title: string } | null;
  next: { id: string; title: string } | null;
}

/**
 * ⭐ #409. Where a post sits in each of its folders, for ME: private posts and drafts
 * count. ⛔ For the admin only. A reader's version is folderPlace, below, and never says
 * how many it leaves out.
 */
export function myPlaces(db: Db, postId: string, locale: string = DEFAULT_LOCALE): MyPlace[] {
  const mine = db
    .select({ id: folders.id, name: nameOf })
    .from(folderPosts)
    .innerJoin(folders, eq(folders.id, folderPosts.folderId))
    .leftJoin(folderTranslations, translationJoin(locale))
    .where(eq(folderPosts.postId, postId))
    .orderBy(asc(nameOf))
    .all();
  return mine.flatMap(({ id, name }) => {
    const members = db
      .select({ id: posts.id, title: postTranslations.title })
      .from(folderPosts)
      .innerJoin(posts, eq(posts.id, folderPosts.postId))
      .innerJoin(postTranslations, and(eq(postTranslations.postId, posts.id), eq(postTranslations.locale, locale)))
      .where(and(eq(folderPosts.folderId, id), isNull(posts.trashedAt)))
      .orderBy(asc(folderPosts.position))
      .all();
    const index = members.findIndex((post) => post.id === postId);
    const pick = (at: number) => members[at] ?? null;
    return index === -1 ? [] : [{ name, position: index + 1, total: members.length, previous: pick(index - 1), next: pick(index + 1) }];
  });
}

/** The slugs of the folders a post is in, whatever its status — for its purge. */
export function folderSlugsFor(db: Db, postId: string): string[] {
  return db
    .select({ slug: folders.slug })
    .from(folderPosts)
    .innerJoin(folders, eq(folders.id, folderPosts.folderId))
    .where(eq(folderPosts.postId, postId))
    .all()
    .map((row) => row.slug)
    .sort();
}

// ---------------------------------------------------------------------------
// Reading — the public side, published only
// ---------------------------------------------------------------------------

function publishedMembers(db: Db, folderId: string, locale: string) {
  return db
    .select({ post: posts, translation: postTranslations })
    .from(folderPosts)
    .innerJoin(posts, eq(posts.id, folderPosts.postId))
    .innerJoin(postTranslations, eq(postTranslations.postId, posts.id))
    .where(and(eq(folderPosts.folderId, folderId), readable(locale)))
    .orderBy(asc(folderPosts.position))
    .all()
    .map(
      (row): PostListItem => ({
        slug: row.post.slug,
        title: row.translation.title,
        summary: row.translation.summary,
        wordCount: row.translation.wordCount,
        readingSeconds: row.translation.readingSeconds,
        publishedAt: row.post.publishedAt,
        updatedAt: row.post.updatedAt,
        pinned: row.post.pinned,
      }),
    );
}

export interface FolderPage {
  folder: FolderRef & { description: string | null };
  posts: PostListItem[];
}

/**
 * ⛔ D4: null when the folder has no PUBLISHED post — a folder of drafts, an
 * emptied one, one of archived posts and one that never existed all 404 alike.
 */
export function getFolderPage(db: Db, slug: string, locale: string = DEFAULT_LOCALE): FolderPage | null {
  const folder = db
    .select({ id: folders.id, slug: folders.slug, name: nameOf, description: descriptionOf })
    .from(folders)
    .leftJoin(folderTranslations, translationJoin(locale))
    .where(eq(folders.slug, slug))
    .get();
  if (!folder) return null;
  const members = publishedMembers(db, folder.id, locale);
  if (members.length === 0) return null;
  return { folder: { slug: folder.slug, name: folder.name, description: folder.description }, posts: members };
}

export interface PublicFolderListItem extends FolderRef {
  postCount: number;
  /** ⭐ #303. A name alone can be ambiguous; the description says what the folder is for. */
  description: string | null;
}

/** Every folder with at least one published post, by name, with how many it holds. */
export function listPublicFolders(db: Db, locale: string = DEFAULT_LOCALE): PublicFolderListItem[] {
  return db
    .select({
      slug: folders.slug,
      name: nameOf,
      postCount: sql<number>`count(${posts.id})`,
      description: descriptionOf,
    })
    .from(folders)
    .leftJoin(folderTranslations, translationJoin(locale))
    .innerJoin(folderPosts, eq(folderPosts.folderId, folders.id))
    .innerJoin(posts, eq(posts.id, folderPosts.postId))
    .innerJoin(postTranslations, and(eq(postTranslations.postId, posts.id), readable(locale)))
    .groupBy(folders.id)
    .orderBy(asc(nameOf))
    .all();
}

/**
 * The folders a PUBLISHED post's page lists. ⚠️ Called only for a post the page
 * has already found published, so every folder here has at least that one
 * published post, and every link here has a page behind it.
 */
export function foldersForPost(db: Db, postId: string, locale: string = DEFAULT_LOCALE): FolderRef[] {
  return db
    .select({ slug: folders.slug, name: nameOf })
    .from(folderPosts)
    .innerJoin(folders, eq(folders.id, folderPosts.folderId))
    .leftJoin(folderTranslations, translationJoin(locale))
    .where(eq(folderPosts.postId, postId))
    .orderBy(asc(nameOf))
    .all();
}

export interface FolderPlace {
  folder: FolderRef;
  /** 1-based, counted over the PUBLISHED posts only. */
  position: number;
  total: number;
  previous: { slug: string; title: string } | null;
  next: { slug: string; title: string } | null;
}

/**
 * ⭐ Where a post sits in a folder, for `/posts/<slug>?folder=<folder>`.
 *
 * ⛔ null — not an error — when the folder does not exist or the post is not a
 * published member of it (D3): the page then falls back to chronological
 * prev/next, exactly as if no `?folder=` had been given.
 */
export function folderPlace(db: Db, folderSlug: string, postSlug: string, locale: string = DEFAULT_LOCALE): FolderPlace | null {
  const folder = db
    .select({ id: folders.id, slug: folders.slug, name: nameOf })
    .from(folders)
    .leftJoin(folderTranslations, translationJoin(locale))
    .where(eq(folders.slug, folderSlug))
    .get();
  if (!folder) return null;

  const members = publishedMembers(db, folder.id, locale);
  const index = members.findIndex((post) => post.slug === postSlug);
  if (index === -1) return null;

  const pick = (post: PostListItem | undefined) => (post ? { slug: post.slug, title: post.title } : null);
  return {
    folder: { slug: folder.slug, name: folder.name },
    position: index + 1,
    total: members.length,
    previous: pick(members[index - 1]),
    next: pick(members[index + 1]),
  };
}
