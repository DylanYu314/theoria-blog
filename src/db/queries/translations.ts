import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { Db } from '@/db/client';
import { postRevisions, posts, postTranslations } from '@/db/schema';
import { revisionId } from '@/db/revision-id';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import type { RenderedPost } from '@/render/publish';
import type { Problem } from '@/translate/tagged';
import { recordPaletteValues } from './palette';
import { reindex } from './publish';
import { encodeRevision } from './revisions';

/** ⭐ #346, #347. The translated rows of `post_translations`: for the admin, the job and the review. */

/** Readers may see it, if its post is published (readable.ts). */
export const isLive = (status: string) => status === 'reviewed' || status === 'human';

/** I have put something into it, public or not, so nothing may write over it unasked. */
export const isMine = (row: { status: string; myPart: string | null }) => isLive(row.status) || row.myPart !== null;

export class TranslationKept extends Error {
  constructor() {
    super('there is a translation I have already read or edited — it was not replaced');
    this.name = 'TranslationKept';
  }
}

/** The English as it was last SAVED, with the revision that is. An autosave is not a save. */
export function sourceOf(db: Db, postId: string) {
  const row = db
    .select({ slug: posts.slug, status: posts.status, title: postTranslations.title, summary: postTranslations.summary, docJson: postTranslations.docJson })
    .from(posts)
    .innerJoin(postTranslations, and(eq(postTranslations.postId, posts.id), eq(postTranslations.locale, DEFAULT_LOCALE)))
    .where(eq(posts.id, postId))
    .get();
  if (!row) return null;
  return { ...row, revisionId: savedRevision(db, postId, DEFAULT_LOCALE) };
}

/**
 * The newest revision that was a save, in one language.
 *
 * ⛔ By id alone. An id is made when the row is written; `created_at` is what the caller said,
 * and a job says the time it STARTED — so its text could be in the row under my version.
 */
export function savedRevision(db: Db, postId: string, locale: string): string | null {
  const revision = db
    .select({ id: postRevisions.id })
    .from(postRevisions)
    .where(and(eq(postRevisions.postId, postId), eq(postRevisions.locale, locale), ne(postRevisions.kind, 'autosave')))
    .orderBy(desc(postRevisions.id))
    .get();
  return revision?.id ?? null;
}

export interface StoredTranslation {
  title: string;
  summary: string;
  docJson: string;
  status: string;
  myPart: 'read' | 'edited' | null;
  /** ⛔ #347. Its newest revision: what a save has to have been looking at. */
  version: string | null;
  /** Blocks that lost their formatting on the way. */
  problems: Problem[];
  sourceRevisionId: string | null;
  updatedAt: number;
}

export function translationOf(db: Db, postId: string, locale: string): StoredTranslation | null {
  const row = db
    .select()
    .from(postTranslations)
    .where(and(eq(postTranslations.postId, postId), eq(postTranslations.locale, locale)))
    .get();
  if (!row) return null;
  return {
    title: row.title,
    summary: row.summary ?? '',
    docJson: row.docJson,
    status: row.translationStatus,
    myPart: row.myPart,
    version: savedRevision(db, postId, locale),
    problems: row.translationNotes ? (JSON.parse(row.translationNotes) as Problem[]) : [],
    sourceRevisionId: row.sourceRevisionId,
    updatedAt: row.updatedAt,
  };
}

export interface MachineTranslation {
  postId: string;
  locale: string;
  title: string;
  summary: string;
  docJson: unknown;
  rendered: RenderedPost;
  sourceRevisionId: string | null;
  problems: Problem[];
  /**
   * I was asked, and said yes: write over the one I have read. ⛔ THAT one — its version. What
   * I did to it after saying yes is not something I agreed to lose.
   */
  replace: { version: string | null } | null;
}

/**
 * Stores what the machine wrote, as `machine`, so no reader sees it (readable.ts).
 *
 * ⛔ The check for one I have read is HERE, in the transaction that would overwrite it. The
 * job ran for up to a minute, and I may have pressed "I've read this" meanwhile.
 *
 * ⛔ `posts` is not touched: a translation changes nothing about the post, least of all
 * its `updated_at`.
 *
 * Returns whether readers could see the one it replaced: then the edge still has it.
 */
export function saveMachineTranslation(db: Db, input: MachineTranslation, now: number): { wasLive: boolean } {
  const docJson = JSON.stringify(input.docJson);
  return db.transaction((tx) => {
    const existing = tx
      .select({ id: postTranslations.id, status: postTranslations.translationStatus, myPart: postTranslations.myPart })
      .from(postTranslations)
      .where(and(eq(postTranslations.postId, input.postId), eq(postTranslations.locale, input.locale)))
      .get();
    const agreed = input.replace !== null && input.replace.version === savedRevision(tx as unknown as Db, input.postId, input.locale);
    if (existing && isMine(existing) && !agreed) throw new TranslationKept();

    const values = {
      postId: input.postId,
      locale: input.locale,
      title: input.title,
      summary: input.summary,
      docJson,
      html: input.rendered.html,
      plainText: input.rendered.plainText,
      tocJson: JSON.stringify(input.rendered.tocJson),
      wordCount: input.rendered.wordCount,
      readingSeconds: input.rendered.readingSeconds,
      translationStatus: 'machine' as const,
      myPart: null,
      sourceRevisionId: input.sourceRevisionId,
      translationNotes: input.problems.length > 0 ? JSON.stringify(input.problems) : null,
      updatedAt: now,
    };
    if (existing) tx.update(postTranslations).set(values).where(eq(postTranslations.id, existing.id)).run();
    else tx.insert(postTranslations).values({ id: ulid(), ...values, createdAt: now }).run();

    // ⭐ A revision, so replacing one I had read is never the end of it.
    tx.insert(postRevisions)
      .values({ id: revisionId(), postId: input.postId, locale: input.locale, ...encodeRevision(docJson), title: input.title, summary: input.summary, kind: 'save', createdAt: now })
      .run();
    reindex(tx as unknown as Db, input.postId, input.locale, input.title, input.summary, input.rendered.plainText);
    recordPaletteValues(tx as unknown as Db, input.rendered.palette);
    return { wasLive: existing !== undefined && isLive(existing.status) };
  });
}

/** ⛔ #347. The Chinese is not the one I was looking at, so what I decided is about another text. */
export class TranslationMoved extends Error {
  constructor() {
    super('the Chinese was saved, published, taken down or translated again since this page was opened, so nothing was saved — reload to see how it is now');
    this.name = 'TranslationMoved';
  }
}

export interface ReviewedTranslation {
  postId: string;
  locale: string;
  /** The version the page showed. */
  version: string | null;
  /**
   * ⛔ And how it stood. Publishing and taking down change no words, so they make no new
   * version: a page opened before one of them would undo it without a word.
   */
  stood: string;
  title: string;
  summary: string;
  /** Null when the body is as it was: then the stored one stays, byte for byte. */
  body: { docJson: string; rendered: RenderedPost } | null;
  publish: boolean;
  /** The English revision it now matches; null leaves it as far behind as it was. */
  caughtUpTo: string | null;
  /** What is still to be looked at. */
  problems: Problem[];
}

/**
 * ⭐ #347. My save of a translation, and the only code that makes one public.
 *
 * ⛔ Only if it is the version I was shown. The job may have replaced it a second ago, and
 * publishing would then put a text online that nobody has read.
 *
 * ⛔ The English is not touched, nor is `posts`.
 */
export function saveReviewedTranslation(db: Db, input: ReviewedTranslation, now: number): { status: 'machine' | 'reviewed' | 'human'; version: string | null } {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const row = tx
      .select()
      .from(postTranslations)
      .where(and(eq(postTranslations.postId, input.postId), eq(postTranslations.locale, input.locale)))
      .get();
    if (!row || row.translationStatus !== input.stood || savedRevision(t, input.postId, input.locale) !== input.version) throw new TranslationMoved();

    const changed = input.body !== null || row.title !== input.title || (row.summary ?? '') !== input.summary;
    const edited = changed || row.myPart === 'edited' || row.translationStatus === 'human';
    const status = !input.publish ? 'machine' : edited ? 'human' : 'reviewed';
    const docJson = input.body?.docJson ?? row.docJson;

    tx.update(postTranslations)
      .set({
        title: input.title,
        summary: input.summary,
        ...(input.body && {
          docJson,
          html: input.body.rendered.html,
          plainText: input.body.rendered.plainText,
          tocJson: JSON.stringify(input.body.rendered.tocJson),
          wordCount: input.body.rendered.wordCount,
          readingSeconds: input.body.rendered.readingSeconds,
        }),
        translationStatus: status,
        myPart: edited ? 'edited' : 'read',
        sourceRevisionId: input.caughtUpTo ?? row.sourceRevisionId,
        translationNotes: input.problems.length > 0 ? JSON.stringify(input.problems) : null,
        updatedAt: now,
      })
      .where(eq(postTranslations.id, row.id))
      .run();

    if (changed) {
      tx.insert(postRevisions)
        .values({
          id: revisionId(),
          postId: input.postId,
          locale: input.locale,
          ...encodeRevision(docJson),
          title: input.title,
          summary: input.summary,
          kind: input.publish ? 'publish' : 'save',
          createdAt: now,
        })
        .run();
      reindex(t, input.postId, input.locale, input.title, input.summary, input.body?.rendered.plainText ?? row.plainText);
      if (input.body) recordPaletteValues(t, input.body.rendered.palette);
    }
    return { status, version: savedRevision(t, input.postId, input.locale) };
  });
}

/** One click, and readers cannot see it. ⭐ It stays mine: nothing replaces it unasked. */
export function takeDownTranslation(db: Db, postId: string, locale: string, now: number): boolean {
  const row = db
    .select({ id: postTranslations.id, status: postTranslations.translationStatus })
    .from(postTranslations)
    .where(and(eq(postTranslations.postId, postId), eq(postTranslations.locale, locale)))
    .get();
  if (!row || !isLive(row.status)) return false;
  db.update(postTranslations)
    .set({ translationStatus: 'machine', myPart: row.status === 'human' ? 'edited' : 'read', updatedAt: now })
    .where(eq(postTranslations.id, row.id))
    .run();
  return true;
}

export interface TranslationProgress {
  state: 'waiting' | 'live';
  /** ⭐ ADR-0005 D5. How many times the English was saved since the one it was made from. */
  behind: number;
}

/**
 * How every post's translation stands, in one query.
 *
 * ⚠️ "Newer than" the source revision, not "different from" it: ids are ULIDs and sort by
 * time, and the 90-day thinning can delete the very revision this was made from.
 */
export function translationProgress(db: Db, locale: string, postId?: string): Map<string, TranslationProgress> {
  const rows = db.all<{ id: string; status: string; behind: number }>(sql`
    SELECT t.post_id AS id, t.translation_status AS status,
      (SELECT count(*) FROM post_revisions r
        WHERE r.post_id = t.post_id AND r.locale = ${DEFAULT_LOCALE} AND r.kind <> 'autosave'
          AND r.id > coalesce(t.source_revision_id, '')) AS behind
    FROM post_translations t
    WHERE t.locale = ${locale} ${postId === undefined ? sql`` : sql`AND t.post_id = ${postId}`}`);
  return new Map(rows.map((row) => [row.id, { state: isLive(row.status) ? 'live' : 'waiting', behind: row.behind }]));
}
