'use server';

import { headers } from 'next/headers';
import { NotAuthorisedError, requireAdmin } from '@/auth/requireAdmin';
import { assertSameOriginHeaders, refusedOrigin } from '@/lib/assertSameOrigin';
import { origin as expectedOrigin } from '@/auth/webauthn';
import { db } from '@/db/client';
import { performReview, performTakeDown } from '@/translate/review';
import type { ReviewInput, ReviewResult } from '@/translate/review';
import type { NameEntry } from '@/db/queries/names';
import { performSaveNames, type NamesResult } from '@/translate/names';

/** ⭐ #347. The review page's buttons. ⛔ requireAdmin() here, for the reason publishAction gives.
 *
 * ⚠️ No revalidatePath: it refreshes the page I am still typing on, and nothing here is cached. */

async function guard(): Promise<string | null> {
  try {
    assertSameOriginHeaders(await headers(), expectedOrigin());
  } catch (error) {
    return refusedOrigin(error);
  }
  try {
    await requireAdmin();
  } catch (error) {
    // ⛔ Said, not thrown: thrown, all the page can say is that something went wrong.
    if (error instanceof NotAuthorisedError) return 'I am not signed in any more — sign in again in another tab, then press this again';
    throw error;
  }
  return null;
}

const now = () => Math.floor(Date.now() / 1000);

export async function saveTranslationAction(input: ReviewInput): Promise<ReviewResult> {
  const refused = await guard();
  if (refused) return { ok: false, error: refused };
  if (typeof input?.postId !== 'string' || typeof input.title !== 'string' || typeof input.summary !== 'string' || typeof input.docJson !== 'string') {
    return { ok: false, error: 'bad request' };
  }
  return performReview(
    db(),
    {
      postId: input.postId,
      version: typeof input.version === 'string' ? input.version : null,
      stood: String(input.stood),
      title: input.title,
      summary: input.summary,
      docJson: input.docJson,
      // ⛔ Exactly true. Anything else keeps it private.
      publish: input.publish === true,
      caughtUpTo: typeof input.caughtUpTo === 'string' ? input.caughtUpTo : null,
      problemBlocks: Array.isArray(input.problemBlocks) ? input.problemBlocks : [],
    },
    now(),
  );
}

export async function takeDownTranslationAction(postId: string): Promise<{ ok: true; purgeFailures: string[] } | { ok: false; error: string }> {
  const refused = await guard();
  if (refused) return { ok: false, error: refused };
  return performTakeDown(db(), String(postId), now());
}

/** ⭐ #369. */
export async function saveNamesAction(entries: NameEntry[]): Promise<NamesResult> {
  const refused = await guard();
  if (refused) return { ok: false, error: refused };
  if (!Array.isArray(entries) || !entries.every((e) => ['tag', 'category', 'folder'].includes(e?.kind) && [e.id, e.name, e.description].every((v) => typeof v === 'string'))) {
    return { ok: false, error: 'bad request' };
  }
  return performSaveNames(db(), entries);
}
