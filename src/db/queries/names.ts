import { eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { categories, categoryTranslations, folderPosts, folders, folderTranslations, posts, postTags, tags, tagTranslations } from '@/db/schema';
import { MAX_FOLDER_DESCRIPTION_LENGTH, MAX_FOLDER_NAME_LENGTH } from './folders';
import { MAX_TAG_NAME_LENGTH } from '@/lib/taxonomy-slug';
import { DEFAULT_LOCALE } from '@/publish/surfaces';

/**
 * ⭐ #369. What a tag, a category or a folder is called in another language.
 *
 * Empty is allowed and means "not named yet": readers then get my English one (#348).
 */

export type NamedKind = 'tag' | 'category' | 'folder';

export interface NameEntry {
  kind: NamedKind;
  id: string;
  name: string;
  /** Folders only. */
  description: string;
}

export interface NamedThing extends NameEntry {
  english: string;
  englishDescription: string;
}

/** Everything a post is filed under, with its name in both languages. */
export function namesForPost(db: Db, postId: string, locale: string): NamedThing[] {
  const pick = <T extends { locale: string }>(rows: T[], wanted: string) => rows.find((row) => row.locale === wanted);
  const out: NamedThing[] = [];
  const add = (kind: NamedKind, id: string, slug: string, rows: { locale: string; name: string; description?: string | null }[]) => {
    const mine = pick(rows, DEFAULT_LOCALE);
    const theirs = pick(rows, locale);
    out.push({
      kind,
      id,
      english: mine?.name ?? slug,
      englishDescription: (kind === 'folder' && mine?.description) || '',
      name: theirs?.name ?? '',
      description: (kind === 'folder' && theirs?.description) || '',
    });
  };

  const category = db.select({ id: categories.id, slug: categories.slug }).from(categories).innerJoin(posts, eq(posts.categoryId, categories.id)).where(eq(posts.id, postId)).get();
  if (category) add('category', category.id, category.slug, db.select().from(categoryTranslations).where(eq(categoryTranslations.categoryId, category.id)).all());
  for (const tag of db.select({ id: tags.id, slug: tags.slug }).from(tags).innerJoin(postTags, eq(postTags.tagId, tags.id)).where(eq(postTags.postId, postId)).orderBy(tags.slug).all()) {
    add('tag', tag.id, tag.slug, db.select().from(tagTranslations).where(eq(tagTranslations.tagId, tag.id)).all());
  }
  for (const folder of db.select({ id: folders.id, slug: folders.slug }).from(folders).innerJoin(folderPosts, eq(folderPosts.folderId, folders.id)).where(eq(folderPosts.postId, postId)).orderBy(folders.slug).all()) {
    add('folder', folder.id, folder.slug, db.select().from(folderTranslations).where(eq(folderTranslations.folderId, folder.id)).all());
  }
  return out;
}

/** ⚠️ Not taxonomyName: NFKC turns `，` and `：` into `,` and `:`, which is wrong in Chinese. */
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();

export type SaveNamesResult = { ok: true; postIds: string[] } | { ok: false; error: string };

/** All of them or none. Returns every post filed under one that changed, whatever its status. */
export function saveNames(db: Db, locale: string, entries: NameEntry[]): SaveNamesResult {
  // ⛔ The English names are written elsewhere, by rules this does not have.
  if (locale === DEFAULT_LOCALE) throw new Error('saveNames is for the other languages');
  const wanted = entries.map((entry) => ({ ...entry, name: tidy(entry.name), description: entry.kind === 'folder' ? tidy(entry.description) : '' }));
  for (const { kind, name, description } of wanted) {
    const most = kind === 'folder' ? MAX_FOLDER_NAME_LENGTH : MAX_TAG_NAME_LENGTH;
    if (name.length > most) return { ok: false, error: `“${name.slice(0, 20)}…” is longer than ${most} characters` };
    if (description.length > MAX_FOLDER_DESCRIPTION_LENGTH) return { ok: false, error: `a description is at most ${MAX_FOLDER_DESCRIPTION_LENGTH} characters` };
    if (description && !name) return { ok: false, error: 'a folder with a Chinese description needs a Chinese name too' };
  }

  return db.transaction((tx): SaveNamesResult => {
    const table = { tag: tags, category: categories, folder: folders };
    for (const { kind, id } of wanted) {
      if (!tx.select({ id: table[kind].id }).from(table[kind]).where(eq(table[kind].id, id)).get()) {
        return { ok: false, error: `one ${kind} no longer exists — reload the page` };
      }
    }
    const ids = (kind: NamedKind) => wanted.filter((entry) => entry.kind === kind).map((entry) => entry.id);
    for (const { kind, id, name, description } of wanted) {
      if (kind === 'tag') {
        if (!name) tx.delete(tagTranslations).where(sql`${tagTranslations.tagId} = ${id} AND ${tagTranslations.locale} = ${locale}`).run();
        else tx.insert(tagTranslations).values({ tagId: id, locale, name }).onConflictDoUpdate({ target: [tagTranslations.tagId, tagTranslations.locale], set: { name } }).run();
      } else if (kind === 'category') {
        if (!name) tx.delete(categoryTranslations).where(sql`${categoryTranslations.categoryId} = ${id} AND ${categoryTranslations.locale} = ${locale}`).run();
        else tx.insert(categoryTranslations).values({ categoryId: id, locale, name }).onConflictDoUpdate({ target: [categoryTranslations.categoryId, categoryTranslations.locale], set: { name } }).run();
      } else {
        const set = { name, description: description || null };
        if (!name) tx.delete(folderTranslations).where(sql`${folderTranslations.folderId} = ${id} AND ${folderTranslations.locale} = ${locale}`).run();
        else tx.insert(folderTranslations).values({ folderId: id, locale, ...set }).onConflictDoUpdate({ target: [folderTranslations.folderId, folderTranslations.locale], set }).run();
      }
    }
    const under = [
      ...tx.select({ id: postTags.postId }).from(postTags).where(inArray(postTags.tagId, ids('tag'))).all(),
      ...tx.select({ id: posts.id }).from(posts).where(inArray(posts.categoryId, ids('category'))).all(),
      ...tx.select({ id: folderPosts.postId }).from(folderPosts).where(inArray(folderPosts.folderId, ids('folder'))).all(),
    ];
    return { ok: true, postIds: [...new Set(under.map((row) => row.id))] };
  });
}
