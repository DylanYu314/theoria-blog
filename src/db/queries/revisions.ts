import { brotliCompressSync, brotliDecompressSync } from 'node:zlib';
import { and, desc, eq, gt } from 'drizzle-orm';
import type { JSONContent } from '@tiptap/react';
import type { Db } from '@/db/client';
import { postRevisions, posts } from '@/db/schema';
import { revisionId } from '@/db/revision-id';

/**
 * ⭐ #302, part 2. The server half of "the editor never loses work": while I type, the
 * editor sends the form here, and it becomes an `autosave` revision.
 *
 * ⛔ An autosave writes a REVISION and nothing else. The post, its html, its search
 * index, its public page — none of them move until I press a button. An autosave that
 * changed the live post would be publishing by accident.
 *
 * ⚠️ Only when the content differs from the newest revision: §2.2 measures identical
 * autosaves as the bulk of the database's growth.
 */

/**
 * ⭐ #317, §2.2. Revisions are written often and read almost never, so their body is
 * brotli-compressed — editor JSON is repetitive, and §2.2 expects 8–12×.
 *
 * ⚠️ Stored as BASE64 in the existing TEXT column rather than as a BLOB: a column whose
 * type changes under drizzle is a migration of every row, and base64 costs a third of
 * what brotli saves. `codec` says which a row is, so `none` rows from before this read
 * exactly as they did.
 */
export function encodeRevision(docJson: string): { docJson: string; codec: 'br' } {
  return { docJson: brotliCompressSync(Buffer.from(docJson, 'utf8')).toString('base64'), codec: 'br' };
}

export function decodeRevision(row: { docJson: string; codec: 'none' | 'br' }): string {
  return row.codec === 'br' ? brotliDecompressSync(Buffer.from(row.docJson, 'base64')).toString('utf8') : row.docJson;
}

export interface AutosaveInput {
  postId: string;
  locale: string;
  title: string;
  summary: string;
  /** Already serialised, exactly as a save would store it. */
  docJson: string;
}

export type AutosaveResult =
  | { ok: true; written: boolean; at: number }
  | { ok: false; reason: 'no-such-post' };

export function autosave(db: Db, input: AutosaveInput, now: number): AutosaveResult {
  const post = db.select({ id: posts.id }).from(posts).where(eq(posts.id, input.postId)).get();
  if (!post) return { ok: false, reason: 'no-such-post' };

  const latest = db
    .select()
    .from(postRevisions)
    .where(and(eq(postRevisions.postId, input.postId), eq(postRevisions.locale, input.locale)))
    .orderBy(desc(postRevisions.createdAt), desc(postRevisions.id))
    .get();
  if (
    latest &&
    decodeRevision(latest) === input.docJson &&
    latest.title === input.title &&
    (latest.summary ?? '') === input.summary
  ) {
    return { ok: true, written: false, at: latest.createdAt };
  }

  db.insert(postRevisions)
    .values({
      id: revisionId(),
      postId: input.postId,
      locale: input.locale,
      ...encodeRevision(input.docJson),
      title: input.title,
      summary: input.summary,
      kind: 'autosave',
      createdAt: now,
    })
    .run();
  return { ok: true, written: true, at: now };
}

export interface PendingAutosave {
  /** Unix seconds. */
  at: number;
  title: string;
  summary: string;
  doc: JSONContent;
}

/**
 * The newest autosave made AFTER the post was last saved — work that exists only as an
 * autosave, from this device or another. `null` when the last save is newer.
 *
 * ⚠️ Strictly after: a save and an autosave in the same second are the save's.
 */
export function pendingAutosave(db: Db, postId: string, locale: string, savedAt: number): PendingAutosave | null {
  const row = db
    .select()
    .from(postRevisions)
    .where(
      and(
        eq(postRevisions.postId, postId),
        eq(postRevisions.locale, locale),
        eq(postRevisions.kind, 'autosave'),
        gt(postRevisions.createdAt, savedAt),
      ),
    )
    .orderBy(desc(postRevisions.createdAt), desc(postRevisions.id))
    .get();
  if (!row) return null;
  try {
    return { at: row.createdAt, title: row.title ?? '', summary: row.summary ?? '', doc: JSON.parse(decodeRevision(row)) as JSONContent };
  } catch {
    // A revision that will not parse is not offered; it stays in history for #317 to show.
    return null;
  }
}

/** "Discard" on the banner: the autosaves after the last save were unwanted. */
export function discardAutosaves(db: Db, postId: string, locale: string, savedAt: number): number {
  return db
    .delete(postRevisions)
    .where(
      and(
        eq(postRevisions.postId, postId),
        eq(postRevisions.locale, locale),
        eq(postRevisions.kind, 'autosave'),
        gt(postRevisions.createdAt, savedAt),
      ),
    )
    .run().changes;
}

// ---------------------------------------------------------------------------
// ⭐ #317. Reading history: the list, one revision, its text, and §2.2's retention.
// ---------------------------------------------------------------------------

export type RevisionKind = 'save' | 'autosave' | 'publish';

/**
 * The words of a document, one block per line — what a diff of prose compares. A block
 * is any node with text directly inside it (a paragraph, a heading, a code block); every
 * other node is walked through.
 */
export function docText(doc: unknown): string {
  const blocks: string[] = [];
  const inline = (node: { text?: unknown; type?: unknown; content?: unknown[] }): string =>
    typeof node.text === 'string' ? node.text : node.type === 'hardBreak' ? ' ' : (node.content ?? []).map((c) => inline(c as never)).join('');
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const children = ((node as { content?: unknown[] }).content ?? []) as Array<{ text?: unknown }>;
    if (children.some((c) => typeof c?.text === 'string')) blocks.push(inline(node as never));
    else children.forEach(walk);
  };
  walk(doc);
  return blocks.join('\n');
}

export interface RevisionSummary {
  id: string;
  kind: RevisionKind;
  createdAt: number;
  /** NULL for revisions written before migration 0009, which kept only the body. */
  title: string | null;
  words: number;
}

/** A post's revisions, newest first. */
export function listRevisions(db: Db, postId: string, locale: string): RevisionSummary[] {
  return db
    .select()
    .from(postRevisions)
    .where(and(eq(postRevisions.postId, postId), eq(postRevisions.locale, locale)))
    .orderBy(desc(postRevisions.createdAt), desc(postRevisions.id))
    .all()
    .map((row) => {
      let words = 0;
      try {
        words = docText(JSON.parse(decodeRevision(row))).split(/\s+/).filter(Boolean).length;
      } catch {
        // an unreadable body still lists, with no count
      }
      return { id: row.id, kind: row.kind, createdAt: row.createdAt, title: row.title, words };
    });
}

export interface Revision {
  id: string;
  /** ⛔ #347. Asked of every caller: a Chinese revision restored into the English editor is a lost post. */
  locale: string;
  kind: RevisionKind;
  createdAt: number;
  title: string | null;
  summary: string | null;
  doc: JSONContent;
}

/** ⛔ Scoped to the post: a revision id from another post's history is not found. */
export function getRevision(db: Db, postId: string, revisionId: string): Revision | null {
  const row = db
    .select()
    .from(postRevisions)
    .where(and(eq(postRevisions.id, revisionId), eq(postRevisions.postId, postId)))
    .get();
  if (!row) return null;
  try {
    return { id: row.id, locale: row.locale, kind: row.kind, createdAt: row.createdAt, title: row.title, summary: row.summary, doc: JSON.parse(decodeRevision(row)) as JSONContent };
  } catch {
    return null;
  }
}

export const KEEP_ALL_DAYS = 90;

/**
 * §2.2: every revision for 90 days, then one per post per day — the NEWEST of that day.
 *
 * ⚠️ "Newest of the day" can never remove a post's only revision, nor its latest: each is
 * the newest of its own day. The test holds both.
 */
export function thinRevisions(db: Db, now: number): number {
  const cutoff = now - KEEP_ALL_DAYS * 86_400;
  return db.$client
    .prepare(
      `DELETE FROM post_revisions WHERE id IN (
         SELECT id FROM (
           SELECT id, created_at,
                  ROW_NUMBER() OVER (
                    PARTITION BY post_id, locale, date(created_at, 'unixepoch')
                    ORDER BY created_at DESC, id DESC
                  ) AS newest
           FROM post_revisions
         ) WHERE newest > 1 AND created_at < ?
       )`,
    )
    .run(cutoff).changes;
}
