'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/auth/requireAdmin';
import { assertSameOriginHeaders, refusedOrigin } from '@/lib/assertSameOrigin';
import { origin as expectedOrigin } from '@/auth/webauthn';
import { db } from '@/db/client';
import { bulkEdit } from '@/db/queries/bulk-edit';
import type { BulkChange } from '@/db/queries/bulk-edit';
import { parseCategory, parseTags, splitTagInput } from '@/lib/taxonomy-slug';
import { purgeCloudflare } from '@/lib/cloudflare';
import { siteUrl } from '@/publish/perform';
import { publicLocales } from '@/db/queries/readable';
import { surfacesFor } from '@/publish/surfaces';

export type BulkOperation = 'category' | 'add-tags' | 'remove-tags' | 'add-to-folder';

export type BulkActionResult =
  | { ok: true; changed: number; unchanged: number; purgeFailures: string[] }
  | { ok: false; error: string };

/** What I typed → a change, through the same parsers the post form saves with. */
function parseChange(operation: string, value: string): BulkChange | { error: string } {
  if (operation === 'category') {
    const parsed = parseCategory(value);
    return 'error' in parsed ? parsed : { kind: 'category', category: parsed.category };
  }
  if (operation === 'add-tags' || operation === 'remove-tags') {
    const parsed = parseTags(splitTagInput(value));
    if ('error' in parsed) return parsed;
    return parsed.tags.length === 0 ? { error: 'which tag?' } : { kind: operation, tags: parsed.tags };
  }
  if (operation === 'add-to-folder') return value ? { kind: 'add-to-folder', folderId: value } : { error: 'which folder?' };
  return { error: 'choose what to change' };
}

/** ⭐ #306. ⛔ requireAdmin() here, for the reason publishAction gives. */
export async function bulkEditAction(input: { ids: string[]; operation: BulkOperation; value: string }): Promise<BulkActionResult> {
  try {
    assertSameOriginHeaders(await headers(), expectedOrigin());
  } catch (error) {
    return { ok: false, error: refusedOrigin(error) };
  }
  await requireAdmin();

  const change = parseChange(String(input.operation), String(input.value ?? ''));
  if ('error' in change) return { ok: false, error: change.error };

  const result = bulkEdit(db(), Array.isArray(input.ids) ? input.ids.map(String) : [], change);
  if (!result.ok) return result;

  /**
   * ⛔ Exactly what saving each post on its own would purge, in one deduplicated list —
   * including the pages a post has just LEFT. A tag page still cached with the old list is
   * the bug #262 was. A draft is on no public page, so it purges nothing.
   */
  const urls = new Set(
    result.changed
      .filter((post) => post.status === 'published')
      .flatMap((post) => surfacesFor({ ...post, locales: publicLocales(db(), post.id) }, siteUrl())),
  );
  const purge = urls.size > 0 ? await purgeCloudflare([...urls].sort()) : { failures: [] };

  revalidatePath('/admin/posts');
  return { ok: true, changed: result.changed.length, unchanged: result.unchanged, purgeFailures: purge.failures };
}
