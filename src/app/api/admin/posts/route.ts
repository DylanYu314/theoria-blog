import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { NotAuthorisedError, requireAdmin } from '@/auth/requireAdmin';
import { assertSameOrigin, refusedOrigin } from '@/lib/assertSameOrigin';
import { origin as expectedOrigin } from '@/auth/webauthn';
import { performPublish } from '@/publish/perform';
import { localePath, DEFAULT_LOCALE } from '@/publish/surfaces';

export const dynamic = 'force-dynamic';

/**
 * Publishing over HTTP, for guard 1 (#39).
 *
 * ⚠️ Why this exists at all, when the editor uses a Server Action: a shell
 * script cannot invoke a Server Action, and guard 1 must run against the built
 * container from outside it. Writing a second publish implementation for the
 * guard would prove that the COPY works, which is not the thing I need to know
 * - so both entry points call performPublish() and the only difference is how
 * the request arrived.
 *
 * ⛔ requireAdmin() is called here, in this file, not inside performPublish().
 * Guard 2 (#40) asserts that every admin route does its own check.
 */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request, expectedOrigin());
  } catch (error) {
    return NextResponse.json({ error: refusedOrigin(error) }, { status: 400 });
  }

  try {
    await requireAdmin();
  } catch (error) {
    // 404, not 401 - no reason to confirm the route exists to someone probing.
    if (error instanceof NotAuthorisedError) {
      return NextResponse.json({ error: 'not found' }, { status: 404 });
    }
    throw error;
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.slug !== 'string' || typeof body.title !== 'string') {
    return NextResponse.json({ error: 'slug and title are required' }, { status: 400 });
  }

  // ⚠️ docJson is a STRING here too, matching the Server Action - see #37.
  const docJson =
    typeof body.docJson === 'string' ? body.docJson : JSON.stringify(body.docJson ?? null);

  /**
   * ⛔ #409. A status it does not know is REFUSED. This published anything that was not the
   * word `draft`, so `private` would have been the one word that put a private post online.
   */
  const status = body.status ?? 'published';
  if (status !== 'draft' && status !== 'published' && status !== 'private') {
    return NextResponse.json({ ok: false, error: 'status must be draft, private or published' }, { status: 400 });
  }

  const result = await performPublish({
    id: typeof body.id === 'string' ? body.id : undefined,
    slug: body.slug,
    locale: typeof body.locale === 'string' ? body.locale : undefined,
    title: body.title,
    summary: typeof body.summary === 'string' ? body.summary : undefined,
    // ⚠️ Only a real boolean counts. `undefined` means "leave it alone", so a
    // truthiness check here would let any stray value unpin a post.
    pinned: typeof body.pinned === 'boolean' ? body.pinned : undefined,
    // ⭐ #217. Absent means "leave them"; anything but an array of strings is ignored
    // the same way, rather than read as "remove every tag".
    tags:
      Array.isArray(body.tags) && body.tags.every((t: unknown) => typeof t === 'string')
        ? (body.tags as string[])
        : undefined,
    // ⭐ #242. A string, '' to clear it; anything else leaves it alone.
    category: typeof body.category === 'string' ? body.category : undefined,
    docJson,
    status,
  });

  if (!result.ok) return NextResponse.json(result, { status: 400 });

  const locale = typeof body.locale === 'string' ? body.locale : DEFAULT_LOCALE;
  for (const path of [localePath(locale, `/posts/${result.slug}`), localePath(locale, '/')]) {
    revalidatePath(path);
  }

  return NextResponse.json(result, { status: 201 });
}
