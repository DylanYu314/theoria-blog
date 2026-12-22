'use server';

import { headers } from 'next/headers';
import { requireAdmin } from '@/auth/requireAdmin';
import { assertSameOriginHeaders, refusedOrigin } from '@/lib/assertSameOrigin';
import { origin as expectedOrigin } from '@/auth/webauthn';
import { db } from '@/db/client';
import { activePreviewLinks, createPreviewLink, revokePreviewLink } from '@/db/queries/preview-links';
import type { PreviewLinkRow } from '@/db/queries/preview-links';

/**
 * ⭐ #319. Making and revoking preview links, from the edit page.
 *
 * ⚠️ The url comes back from `create` ONCE: only the token's hash is kept, so the list
 * afterwards can show when each link was made and when it expires, but never the link.
 */

export type CreatePreviewResult =
  | { ok: true; url: string; expiresAt: number; links: PreviewLinkRow[] }
  | { ok: false; error: string };

async function guard(): Promise<string | null> {
  try {
    assertSameOriginHeaders(await headers(), expectedOrigin());
  } catch (error) {
    return refusedOrigin(error);
  }
  await requireAdmin();
  return null;
}

export async function createPreviewLinkAction(postId: string): Promise<CreatePreviewResult> {
  const refused = await guard();
  if (refused) return { ok: false, error: refused };
  const now = Math.floor(Date.now() / 1000);
  const made = createPreviewLink(db(), postId, now);
  if (!made) return { ok: false, error: 'this post is private, or no longer exists' };
  return { ok: true, url: `${expectedOrigin()}/preview/${made.token}`, expiresAt: made.expiresAt, links: activePreviewLinks(db(), postId, now) };
}

export async function revokePreviewLinkAction(
  postId: string,
  linkId: string,
): Promise<{ ok: true; links: PreviewLinkRow[] } | { ok: false; error: string }> {
  const refused = await guard();
  if (refused) return { ok: false, error: refused };
  const now = Math.floor(Date.now() / 1000);
  revokePreviewLink(db(), linkId, now);
  return { ok: true, links: activePreviewLinks(db(), postId, now) };
}
