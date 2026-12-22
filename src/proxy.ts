import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@/auth/session';
import { db } from '@/db/client';
import { WORDS } from '@/i18n/words';
import { pageExists } from '@/lib/page-exists';
import { checkRateLimit } from '@/lib/rate-limit';
import { FOLDER_PARAM } from '@/lib/taxonomy-slug';
import { SORT_PARAM } from '@/lib/post-sort';

/**
 * Next 16's renamed middleware. It does five unrelated, cheap things.
 *
 * 1. A cookie-SHAPE check in front of the admin tree.
 *
 * ⭐ An optimisation, NOT the control. It only looks at the cookie's shape, and Next's own docs warn that a
 * matcher change or a moved Server Action silently removes proxy coverage.
 * `requireAdmin()` inside every admin route is the authority, and guard 2
 * asserts both halves. Guard 2 probes every admin route twice for exactly this
 * reason: with no cookie the 404 below is what answers, which says nothing
 * about requireAdmin().
 *
 * ⛔ 404, not 401: no reason to confirm to someone probing that /admin exists.
 * And the ordinary 404 PAGE, not an empty body - see REFUSED_PATH (#139).
 *
 * 2. The cacheable header on public pages.
 *
 * ⛔ Issue #52. The public pages are `force-dynamic`, and Next marks those
 * `private, no-cache, no-store` - so Cloudflare would cache nothing and the
 * whole of §2.3's edge design would be inert, with `surfacesFor()` purging a
 * cache that never holds anything and nothing reporting it.
 *
 * ⚠️ Dynamic and cacheable are not opposites, and I had conflated them.
 * "Dynamic" means the ORIGIN renders per request; `s-maxage` means SHARED
 * CACHES may hold the result. This blog wants both.
 *
 * 3. The cache header on the published stylesheet (#141), which is a different
 * header for a different reason - see STYLESHEET_PATH below.
 *
 * 4. ⭐ #275. A public address with nothing behind it gets a 404 that is real HTML.
 *
 * 5. ⭐ #379. A limit on searches: the one public page that is never held at the edge and
 *    asks the database something new every time.
 */

const PUBLIC_ADMIN_PATHS = ['/admin/sign-in', '/admin/enrol'];

/**
 * ⛔ #139. Where a refused admin request is rewritten to, so what answers is the
 * site's ORDINARY 404 page.
 *
 * It used to be `new NextResponse(null, { status: 404 })` - an empty body, while
 * every other 404 on the site is a page. That failed both ways at once: the 0
 * bytes told anyone probing which paths were admin paths, which is the one thing
 * the 404 exists to hide, and it gave me a blank white screen I could not tell
 * from a broken deploy.
 *
 * ⭐ A leading underscore because the App Router treats `_folder` as private and
 * never routes it, so this path can never become a real page by accident. A
 * rewrite keeps the browser's url as the admin path; only the response changes.
 *
 * ⚠️ No "sign in here" link, on purpose - that would confirm /admin exists. The
 * proof that this is byte-for-byte a missing page is guard 2's, against the
 * running container, because only the rendered response can show it.
 */
export const REFUSED_PATH = '/_refused';

/**
 * ⚠️ One hour, not one year. Cloudflare's free plan has no cache-tag purge -
 * only by URL - so a surface `surfacesFor()` misses serves stale for exactly
 * one TTL. One hour is the blast radius I accept for a bug I should expect to
 * have; a year makes a small mistake permanent.
 */
export const PUBLIC_EDGE_TTL_SECONDS = 3600;

/**
 * `max-age=0` so my own browser always revalidates and I never see a stale page
 * I just edited. `s-maxage` applies to shared caches only, which is Cloudflare.
 */
export const PUBLIC_CACHE_CONTROL =
  `public, max-age=0, s-maxage=${PUBLIC_EDGE_TTL_SECONDS}, stale-while-revalidate=60`;

/**
 * ⭐ The published stylesheet, and the only versioned asset on the site (#141).
 *
 * It left Next's css pipeline so that the editor's preview iframe could name it,
 * and with it went the content-hashed filename that made a changed stylesheet
 * reach readers immediately. `?v=<sha>` restores that, and this is where the
 * long cache it buys is actually granted.
 *
 * ⛔ Only for a REAL sha. `?v=unknown` is a dev server or an image not built by
 * image.yml - exactly the builds /api/health refuses to vouch for - and caching
 * one of those for a year at the edge would be unfixable without a purge.
 * So the two answers are deliberately different, and both are asserted.
 */
export const STYLESHEET_PATH = '/post.css';

export const STYLESHEET_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/** What an unversioned or unidentifiable build gets instead: revalidate always. */
export const STYLESHEET_UNVERSIONED_CACHE_CONTROL = 'public, max-age=0, must-revalidate';

/**
 * ⛔ THE SHORT SHA. `image.yml` passes `GIT_SHA=$(git rev-parse --short HEAD)` -
 * seven characters - and /api/health reports exactly that, which is why the live
 * site says `commit: "2e2807e"`.
 *
 * ⚠️ I wrote this as a 40-character check first, and verified it by starting a
 * production build with a full sha I typed myself. It passed. In the real image
 * it would have rejected every build, the long cache would never once have been
 * granted, and nothing would have said so - the page looks identical either way.
 *
 * ⚠️ `npm run image-commit` prints a FULL sha. That is a different thing for a
 * different job (the drift check), and conflating the two is what produced the
 * wrong rule. So: seven to forty lowercase hex. `unknown` contains no hex-only
 * seven characters and is rejected, which is the half that must keep working.
 */
export function isBuildSha(version: string | null): boolean {
  return version !== null && /^[0-9a-f]{7,40}$/.test(version);
}

export function isAdminPath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/') || pathname.startsWith('/api/admin');
}

/**
 * ⭐ #348. The Chinese pages are the English ones behind `/zh`, so one list answers for both.
 * ⛔ `/zh` and `/zh/…` only: `/zhx` is not one of mine.
 */
function inEnglish(pathname: string): string {
  if (pathname === '/zh') return '/';
  return pathname.startsWith('/zh/') ? pathname.slice(3) : pathname;
}

/**
 * ⭐ AN ALLOWLIST, and here that is the safe polarity - the opposite of the rule
 * for `paths-ignore` in CI.
 *
 * CI's denylist fails OPEN: anything nobody remembered to list still gets
 * tested. Caching is the reverse - anything nobody remembered to list simply is
 * not cached, which costs a little speed and leaks nothing. An `if (isAdmin)
 * return false` denylist here would fail OPEN, and failing open means caching a
 * signed-in page at the edge.
 *
 * ⛔ So no denylist lines. I wrote three of them first - admin, /api, /_next -
 * and then removed the admin check on purpose to watch a test fail. Nothing
 * failed, because none of them was reachable: a path that is neither `/` nor
 * `/posts/...` already returns false. Unreachable defensive code cannot be
 * tested, so it is not defence, it is decoration.
 *
 * Adding a surface (tags, categories, search) means adding it here, deliberately.
 * ⭐ #217: /tags/ added — and to the matcher below, or this never runs for it.
 * ⭐ #244: /archive, the same way.
 * ⭐ #242: /categories/, the same way.
 * ⭐ #218: /folders and /folders/, the same way — but see hasUncachedQuery.
 * ⭐ #305: /tags and /categories themselves, which the matcher already reached.
 */
export function isCacheablePublicPath(asked: string): boolean {
  const pathname = inEnglish(asked);
  return (
    pathname === '/' ||
    pathname === '/archive' ||
    pathname === '/folders' ||
    pathname === '/tags' ||
    pathname === '/categories' ||
    pathname.startsWith('/folders/') ||
    pathname.startsWith('/posts/') ||
    pathname.startsWith('/tags/') ||
    pathname.startsWith('/categories/')
  );
}

/**
 * ⛔ #218. A post read THROUGH A FOLDER — `/posts/x?folder=y` — is never held at
 * the edge, and this is the one public answer that says so out loud.
 *
 * Cloudflare's cache rule keeps the query string in the key (runbook: *ignore
 * query string* off), so `/posts/x?folder=y` is its own cache entry and purging
 * `/posts/x` does not touch it. Its prev/next come from the folder's ORDER, so a
 * reorder would leave every member's in-folder view pointing at the old next for
 * an hour, and purging them all on every reorder is the purge budget gone.
 *
 * ⚠️ Explicit, not "leave Next's default": what Cloudflare does with NO header
 * depends on a dashboard field, and `private` means the same thing to every cache.
 * The bare post url keeps the public header — both halves are asserted.
 */
export const UNCACHED_CACHE_CONTROL = 'private, no-store';

export function hasUncachedQuery(pathname: string, search: URLSearchParams): boolean {
  // ⭐ #305. `?sort=title` is the same case: its own cache entry, which nothing purges.
  return (inEnglish(pathname).startsWith('/posts/') && search.has(FOLDER_PARAM)) || search.has(SORT_PARAM);
}

/**
 * ⭐ #275. The page under `/zh/[...missing]`: the Chinese 404. The English one is REFUSED_PATH.
 */
export const MISSING_IN_CHINESE = '/zh/nothing-here';

/** ⛔ When the database cannot be asked, the page is let through to answer for itself. */
function isMissing(request: NextRequest): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  try {
    return !pageExists(db(), request.nextUrl.pathname);
  } catch (error) {
    console.error('could not look up the page:', error instanceof Error ? error.message : error);
    return false;
  }
}

/** ⭐ #379. In the reader's language, since a person can reach this by searching quickly. */
function tooManySearches(retryAfter: number, isChinese: boolean): NextResponse {
  const words = WORDS[isChinese ? 'zh' : 'en'].search;
  const page =
    `<!doctype html><html lang="${isChinese ? 'zh' : 'en'}"><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width"><title>${words.title}</title><p>${words.tooMany(retryAfter)}</p></html>`;
  return new NextResponse(page, {
    status: 429,
    headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': String(retryAfter), 'cache-control': 'no-store' },
  });
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // ⚠️ Before anything asks the database. The empty form costs nothing, so it is not counted.
  if (inEnglish(pathname) === '/search' && request.nextUrl.searchParams.has('q')) {
    const limit = checkRateLimit('search', request.headers, pathname);
    if (!limit.allowed) return tooManySearches(limit.retryAfter, inEnglish(pathname) !== pathname);
  }

  if (pathname === STYLESHEET_PATH) {
    const response = NextResponse.next();
    response.headers.set(
      'Cache-Control',
      isBuildSha(request.nextUrl.searchParams.get('v'))
        ? STYLESHEET_CACHE_CONTROL
        : STYLESHEET_UNVERSIONED_CACHE_CONTROL,
    );
    return response;
  }

  const isPublic = isCacheablePublicPath(pathname);
  const isChinese = inEnglish(pathname) !== pathname;
  const missing = (isPublic || isChinese) && isMissing(request);
  // ⚠️ With no route behind it REFUSED_PATH is a 404 already. The Chinese page has to be told.
  const answer = () =>
    !missing
      ? NextResponse.next()
      : isChinese
        ? NextResponse.rewrite(new URL(MISSING_IN_CHINESE, request.url), { status: 404 })
        : NextResponse.rewrite(new URL(REFUSED_PATH, request.url));

  if (isPublic) {
    const response = answer();
    response.headers.set(
      'Cache-Control',
      hasUncachedQuery(pathname, request.nextUrl.searchParams) ? UNCACHED_CACHE_CONTROL : PUBLIC_CACHE_CONTROL,
    );
    return response;
  }

  if (missing) return answer();

  if (PUBLIC_ADMIN_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return NextResponse.next();
  }

  if (isAdminPath(pathname)) {
    const cookie = request.cookies.get(SESSION_COOKIE)?.value;
    // Shape only: a 32-byte base64url token is 43 characters.
    if (!cookie || cookie.length < 40) {
      return NextResponse.rewrite(new URL(REFUSED_PATH, request.url));
    }
  }

  return NextResponse.next();
}

/**
 * ⚠️ /api/auth/* is deliberately NOT here: sign-in, enrolment and recovery-code
 * redemption are all reached with no session at all, and a cookie-shape 404 in
 * front of them would be a lockout that looks exactly like security.
 * /api/admin/* has no such case - every handler under it already requires a
 * session, so the cheap check costs nothing and closes nothing.
 *
 * `/`, `/post.css` and `/posts/:path*` are here only to set a cache header -
 * isAdminPath() is what decides whether the 404 logic applies, never the matcher
 * alone.
 *
 * ⛔ `/post.css` must stay in this list. Without it the proxy never runs for the
 * stylesheet, Next's own default header applies, and the `?v=<sha>` in every
 * page's <link> buys nothing - silently, because the page still looks right.
 */
export const config = {
  matcher: ['/', '/archive', '/search', '/post.css', '/posts/:path*', '/tags/:path*', '/categories/:path*', '/folders/:path*', '/zh/:path*', '/admin/:path*', '/api/admin/:path*'],
};
