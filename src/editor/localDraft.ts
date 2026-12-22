import type { JSONContent } from '@tiptap/react';

/**
 * ⭐ #302, part 1. Unsaved work survives the page going away.
 *
 * The editor's state lives in React, so anything that throws the page away lost it:
 * closing the tab, a reload, a click on a nav link, Chrome's Memory Saver discarding a
 * background tab. This keeps a copy of the form in the browser's own storage while it
 * differs from what the server last saved, and offers it back when the post is opened.
 *
 * ⛔ It never restores on its own. The server copy may be newer — saved from another
 * device — so the choice is mine, and the banner says when the server has moved since.
 *
 * ⚠️ localStorage, deliberately, and only in the ADMIN. It is my browser holding my own
 * unsaved writing; nothing here is about a reader, so /privacy is unaffected. Part 2 of
 * #302 is the server half — revisions — which is Phase 5.
 */

export const LOCAL_DRAFT_VERSION = 1;
const KEY_PREFIX = 'theoria:unsaved:';

/** Everything the form would send, and nothing it derives. */
export interface DraftFields {
  title: string;
  slug: string;
  slugTouched: boolean;
  summary: string;
  pinned: boolean;
  tagText: string;
  category: string;
  doc: JSONContent;
  /** ⭐ #347. The version this was typed over, where the page has one. Not content. */
  version?: string | null;
  /** ⭐ #347. Where each listed problem had moved to. */
  blocks?: number[];
}

export interface LocalDraft extends DraftFields {
  v: typeof LOCAL_DRAFT_VERSION;
  /** Milliseconds. When this copy was written. */
  savedAt: number;
}

export type WriteResult = { ok: true; at: number } | { ok: false; reason: string };

/** One copy per post; a post not yet saved has none of its own, so it is `new`. */
export function draftKey(postId: string | undefined): string {
  return `${KEY_PREFIX}${postId ?? 'new'}`;
}

/**
 * ⚠️ The storage itself can throw just by being READ — `window.localStorage` is a
 * getter that raises in some private modes. So the accessor is wrapped, and every
 * caller takes the storage as an argument: the tests hand in a fake, and a stub that is
 * not in the call path cannot pretend to be.
 */
export function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function isDoc(value: unknown): value is JSONContent {
  return typeof value === 'object' && value !== null && (value as { type?: unknown }).type === 'doc';
}

/** Anything that is not exactly the shape this writes is ignored, never half-applied. */
export function parseDraft(raw: string | null): LocalDraft | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const d = value as Record<string, unknown>;
  if (d.v !== LOCAL_DRAFT_VERSION || typeof d.savedAt !== 'number') return null;
  for (const field of ['title', 'slug', 'summary', 'tagText', 'category'] as const) {
    if (typeof d[field] !== 'string') return null;
  }
  if (typeof d.slugTouched !== 'boolean' || typeof d.pinned !== 'boolean') return null;
  if (!isDoc(d.doc)) return null;
  return value as LocalDraft;
}

export function readDraft(storage: Storage | null, key: string): LocalDraft | null {
  if (!storage) return null;
  try {
    return parseDraft(storage.getItem(key));
  } catch {
    return null;
  }
}

/**
 * ⭐ #347. Every copy whose key starts with this, newest first. ⛔ For a page that gives each
 * TAB its own key: with one between them, typing in one tab deletes what the other kept.
 */
export function draftsUnder(storage: Storage | null, prefix: string): { key: string; draft: LocalDraft }[] {
  const found: { key: string; draft: LocalDraft }[] = [];
  try {
    for (let i = 0; storage && i < storage.length; i++) {
      const key = storage.key(i);
      const draft = key?.startsWith(prefix) ? readDraft(storage, key) : null;
      if (key && draft) found.push({ key, draft });
    }
  } catch {
    // No storage: nothing was kept, so there is nothing to offer.
  }
  return found.sort((a, b) => b.draft.savedAt - a.draft.savedAt);
}

/** The fields alone, in a fixed order, so two equal forms compare equal as strings. */
function fingerprint(f: DraftFields): string {
  return JSON.stringify([f.title, f.slug, f.slugTouched, f.summary, f.pinned, f.tagText, f.category, f.doc]);
}

export function sameContent(a: DraftFields, b: DraftFields): boolean {
  return fingerprint(a) === fingerprint(b);
}

/**
 * ⛔ The indicator must never be optimistic (plan, Part 10: "the editor loses work").
 * So a write is READ BACK, and only a copy that comes back identical counts as kept.
 * A quota error, a private window or a storage that silently drops writes all end up
 * as `ok: false` with the reason, which the form shows.
 */
export function writeDraft(
  storage: Storage | null,
  key: string,
  fields: DraftFields,
  now: number = Date.now(),
): WriteResult {
  if (!storage) return { ok: false, reason: 'this browser offers no storage here' };
  const draft: LocalDraft = { v: LOCAL_DRAFT_VERSION, savedAt: now, ...fields };
  const raw = JSON.stringify(draft);
  try {
    storage.setItem(key, raw);
    if (storage.getItem(key) !== raw) return { ok: false, reason: 'the browser did not keep what was written' };
    return { ok: true, at: now };
  } catch (error) {
    // ⚠️ By its name, not instanceof Error: a DOMException is not an Error everywhere
    // (it is not in jsdom), and the quota case is exactly a DOMException.
    const name = typeof (error as { name?: unknown })?.name === 'string' ? (error as { name: string }).name : '';
    return {
      ok: false,
      reason: name === 'QuotaExceededError' ? "the browser's storage for this site is full" : `the browser refused (${name || 'unknown error'})`,
    };
  }
}

export function clearDraft(storage: Storage | null, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    // Nothing to report: a copy that cannot be removed is one that is offered again,
    // and offering it again is the safe direction.
  }
}
