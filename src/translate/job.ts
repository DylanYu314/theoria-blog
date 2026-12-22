import { and, desc, eq, sql } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { Db } from '@/db/client';
import { isLive, isMine, saveMachineTranslation, sourceOf, TranslationKept, translationOf, translationProgress } from '@/db/queries/translations';
import { jobs } from '@/db/schema';
import { TRANSLATE } from '@/jobs/kinds';
import { embedUrlsIn, resolveEmbeds } from '@/embeds/resolve';
import { renderPost } from '@/render/publish';
import { purgeTranslation } from './review';
import { applyReplies, plainUnit, readReply, unitsOf, type JsonNode, type Problem, type Unit } from './tagged';
import { TARGET_LOCALE, TranslatorRefused, translatorFrom, type Translator } from './translator';

/**
 * ⭐ #346, ADR-0005 D7. "Translate to Chinese", as a job: I press a button and carry on.
 *
 * ⛔ Asked for, never automatic. Publishing does not wait for it and cannot fail by it.
 */
interface Request {
  postId: string;
  replace: boolean;
}

interface Payload {
  postId: string;
  /** ⛔ The version I agreed to lose, when I was asked. */
  replace: { version: string | null } | null;
}

export type Queued = { ok: true; already: boolean } | { ok: false; error: string };

const latestJob = (db: Db, postId: string) =>
  db
    .select()
    .from(jobs)
    .where(and(eq(jobs.kind, TRANSLATE), sql`json_extract(${jobs.payload}, '$.postId') = ${postId}`))
    .orderBy(desc(jobs.createdAt), desc(jobs.id))
    .get();

/**
 * Queues one. ⛔ One at a time for a post, decided in a transaction: pressing twice must
 * not pay twice.
 */
export function queueTranslation(db: Db, input: Request, now: number): Queued {
  const source = sourceOf(db, input.postId);
  if (!source) return { ok: false, error: 'this post no longer exists' };
  // ⛔ ADR-0005 D3. A draft is never sent to anyone.
  if (source.status !== 'published') return { ok: false, error: 'only a published post is sent to the translator' };
  const existing = translationOf(db, input.postId, TARGET_LOCALE);
  if (existing && isMine(existing) && !input.replace) return { ok: false, error: new TranslationKept().message };

  return db.transaction((tx) => {
    const waiting = latestJob(tx as unknown as Db, input.postId);
    if (waiting && (waiting.status === 'pending' || waiting.status === 'running')) return { ok: true, already: true };
    const payload: Payload = { postId: input.postId, replace: input.replace ? { version: existing?.version ?? null } : null };
    tx.insert(jobs)
      .values({ id: ulid(), kind: TRANSLATE, payload: JSON.stringify(payload), runAfter: now, createdAt: now })
      .run();
    return { ok: true, already: false };
  });
}

function translateUnits(doc: JsonNode, title: string, summary: string) {
  const body = unitsOf(doc);
  // The title and summary are not in the document, and go the same way.
  const extra = [
    { name: 'title', unit: plainUnit(title), was: title },
    { name: 'summary', unit: plainUnit(summary), was: summary },
  ];
  const sent = extra.flatMap((e) => (e.unit ? [e.unit] : []));
  return { body, extra, all: [...sent, ...body] };
}

/** How many characters DeepL will count: the text as sent, by code point. */
export function charactersIn(units: Unit[]): number {
  return units.reduce((n, unit) => n + [...unit.xml].length, 0);
}

export function translationCost(source: { title: string; summary: string | null; docJson: string }): number {
  return charactersIn(translateUnits(JSON.parse(source.docJson) as JsonNode, source.title, source.summary ?? '').all);
}

/** `clock` and not a time: the wait for DeepL is up to a minute, and this is written after it. */
export async function translatePost(db: Db, translator: Translator, input: Payload, clock: () => number): Promise<void> {
  const source = sourceOf(db, input.postId);
  if (!source) throw new TranslatorRefused('this post no longer exists');
  // ⛔ Again, here: it may have been unpublished since the button.
  if (source.status !== 'published') throw new TranslatorRefused('the post is no longer published, so it was not sent');

  const doc = JSON.parse(source.docJson) as JsonNode;
  const { body, extra, all } = translateUnits(doc, source.title, source.summary ?? '');
  const replies = await translator.translate(
    all.map((unit) => unit.xml),
    [source.title, source.summary ?? ''].filter(Boolean).join('. '),
  );

  let at = 0;
  const problems: Problem[] = [];
  const [title, summary] = extra.map(({ name, unit, was }) => {
    if (!unit) return was;
    const read = readReply(unit, replies[at++]!);
    if (!read.ok) problems.push({ path: [], attribute: name, source: was, reason: read.reason, lost: read.lost });
    return read.content.map((node) => node.text ?? '').join('').trim();
  }) as [string, string];
  const translated = applyReplies(doc, body, replies.slice(at));
  problems.push(...translated.problems);

  // The path a save takes: the embeds, the render, the sanitiser.
  const embeds = await resolveEmbeds(db, embedUrlsIn(translated.doc));
  const rendered = await renderPost(translated.doc, { embeds: embeds.views });
  const { wasLive } = saveMachineTranslation(
    db,
    { postId: input.postId, locale: TARGET_LOCALE, title, summary, docJson: translated.doc, rendered, sourceRevisionId: source.revisionId, problems, replace: input.replace },
    clock(),
  );
  // ⛔ A live one has just gone private, and the edge would go on serving it for an hour.
  if (wasLive) {
    const failures = await purgeTranslation(db, input.postId);
    if (failures.length > 0) throw new TranslatorRefused(`it is translated, but the old Chinese page may be served for up to an hour: ${failures.join('; ')}`);
  }
}

/** What the runner calls. */
export async function runTranslation(db: Db, _now: number, payload: string | null): Promise<void> {
  const translator = translatorFrom();
  if (!translator) throw new TranslatorRefused('no translator is set up — DEEPL_API_KEY is empty');
  await translatePost(db, translator, JSON.parse(payload ?? '{}') as Payload, () => Math.floor(Date.now() / 1000));
}

export interface TranslationState {
  /** The job: waiting or working, failed with why, or nothing going on. */
  job: { state: 'idle' } | { state: 'working' } | { state: 'failed'; error: string };
  stored: { live: boolean; mine: boolean; title: string; at: number; problems: number; behind: number } | null;
}

export function translationState(db: Db, postId: string): TranslationState {
  const job = latestJob(db, postId);
  const stored = translationOf(db, postId, TARGET_LOCALE);
  return {
    job:
      job?.status === 'pending' || job?.status === 'running'
        ? { state: 'working' }
        : job?.status === 'failed'
          ? { state: 'failed', error: job.lastError ?? 'it failed, and did not say why' }
          : { state: 'idle' },
    stored: stored && {
      live: isLive(stored.status),
      mine: isMine(stored),
      title: stored.title,
      at: stored.updatedAt,
      problems: stored.problems.length,
      behind: translationProgress(db, TARGET_LOCALE, postId).get(postId)?.behind ?? 0,
    },
  };
}
