'use server';

import { headers } from 'next/headers';
import { requireAdmin } from '@/auth/requireAdmin';
import { assertSameOriginHeaders, refusedOrigin } from '@/lib/assertSameOrigin';
import { origin as expectedOrigin } from '@/auth/webauthn';
import { db } from '@/db/client';
import { queueTranslation, translationState } from '@/translate/job';
import type { TranslationState } from '@/translate/job';
import { translatorFrom } from '@/translate/translator';
import type { Usage } from '@/translate/translator';

/** ⭐ #346. "Translate to Chinese", and how it is going. */

export type TranslationAnswer = { ok: true; translation: TranslationState } | { ok: false; error: string };

async function guard(): Promise<string | null> {
  try {
    assertSameOriginHeaders(await headers(), expectedOrigin());
  } catch (error) {
    return refusedOrigin(error);
  }
  await requireAdmin();
  return null;
}

export async function translateAction(postId: string, replace: boolean): Promise<TranslationAnswer> {
  const refused = await guard();
  if (refused) return { ok: false, error: refused };
  if (!translatorFrom()) return { ok: false, error: 'no translator is set up — DEEPL_API_KEY is empty' };
  const queued = queueTranslation(db(), { postId: String(postId), replace: replace === true }, Math.floor(Date.now() / 1000));
  if (!queued.ok) return queued;
  return { ok: true, translation: translationState(db(), postId) };
}

export async function translationStateAction(postId: string): Promise<TranslationAnswer> {
  const refused = await guard();
  if (refused) return { ok: false, error: refused };
  return { ok: true, translation: translationState(db(), String(postId)) };
}

/** Asked of DeepL itself: a count kept here would miss whatever else uses the key. */
export async function translatorUsageAction(): Promise<{ ok: true; usage: Usage } | { ok: false; error: string }> {
  const refused = await guard();
  if (refused) return { ok: false, error: refused };
  // Five seconds: it is a number beside a button, not worth waiting a minute for.
  const translator = translatorFrom(process.env, 5_000);
  if (!translator) return { ok: false, error: 'no translator is set up' };
  try {
    return { ok: true, usage: await translator.usage() };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
