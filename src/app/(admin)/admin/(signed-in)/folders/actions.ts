'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/auth/requireAdmin';
import { assertSameOriginHeaders, refusedOrigin } from '@/lib/assertSameOrigin';
import { origin as expectedOrigin } from '@/auth/webauthn';
import { db } from '@/db/client';
import { createFolder, deleteFolder, saveFolder } from '@/db/queries/folders';
import type { FolderSaveInput } from '@/db/queries/folders';
import { liveLocales } from '@/db/queries/readable';
import { purgeCloudflare } from '@/lib/cloudflare';
import { siteUrl } from '@/publish/perform';
import { folderSurfaces } from '@/publish/surfaces';

/**
 * ⭐ #218. Building a folder — the way in. Membership is a list I build, so it is
 * built here, on the folder, not as a field on the post form.
 *
 * ⛔ requireAdmin() in EVERY action, for the reason publishAction gives: a Server
 * Action is reachable by POST from anywhere, and the proxy cannot see this file.
 */

const everyLanguage = (folder: { slug: string; postSlugs: string[] }) => liveLocales(db()).flatMap((locale) => folderSurfaces(folder, siteUrl(), locale));

type Refused = { ok: false; error: string };

/**
 * ⚠️ The origin check is shared; requireAdmin() deliberately is NOT. Guard 2 reads
 * this file for the call, and a helper would let a fourth action that forgot the
 * helper pass the guard on the strength of the other three.
 */
async function crossOrigin(): Promise<Refused | null> {
  try {
    assertSameOriginHeaders(await headers(), expectedOrigin());
    return null;
  } catch (error) {
    return { ok: false, error: refusedOrigin(error) };
  }
}

export async function createFolderAction(name: string): Promise<{ ok: true; id: string } | Refused> {
  const refused = await crossOrigin();
  if (refused) return refused;
  await requireAdmin();

  // ⚠️ Nothing to purge: a new folder is empty, and an empty folder has no page.
  const made = createFolder(db(), { name });
  if (!made.ok) return made;
  revalidatePath('/admin/folders');
  return { ok: true, id: made.id };
}

export async function saveFolderAction(
  input: Omit<FolderSaveInput, 'now' | 'locale'>,
): Promise<{ ok: true; purgeFailures: string[] } | Refused> {
  const refused = await crossOrigin();
  if (refused) return refused;
  await requireAdmin();

  const saved = saveFolder(db(), {
    id: String(input.id),
    name: String(input.name),
    description: String(input.description ?? ''),
    postIds: Array.isArray(input.postIds) ? input.postIds.map(String) : [],
  });
  if (!saved.ok) return saved;

  /**
   * ⛔ The folder page, the folder index, and the bare page of every published
   * post whose membership changed. ⚠️ NOT the in-folder views
   * (`/posts/x?folder=y`) — the proxy never lets the edge hold those, which is
   * the only reason a reorder can purge so little. See src/proxy.ts.
   */
  const purge = await purgeCloudflare(everyLanguage({ slug: saved.slug, postSlugs: saved.changedPostSlugs }));
  revalidatePath('/admin/folders');
  return { ok: true, purgeFailures: purge.failures };
}

export async function deleteFolderAction(id: string): Promise<{ ok: true } | Refused> {
  const refused = await crossOrigin();
  if (refused) return refused;
  await requireAdmin();

  const deleted = deleteFolder(db(), String(id));
  if (!deleted) return { ok: false, error: 'no such folder' };

  await purgeCloudflare(everyLanguage({ slug: deleted.slug, postSlugs: deleted.memberSlugs }));
  revalidatePath('/admin/folders');
  return { ok: true };
}
