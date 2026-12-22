import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  proxy,
  config,
  isAdminPath,
  isCacheablePublicPath,
  PUBLIC_CACHE_CONTROL,
  PUBLIC_EDGE_TTL_SECONDS,
  STYLESHEET_PATH,
  STYLESHEET_CACHE_CONTROL,
  STYLESHEET_UNVERSIONED_CACHE_CONTROL,
  isBuildSha,
  REFUSED_PATH,
  MISSING_IN_CHINESE,
} from '../src/proxy';
import { SESSION_COOKIE } from '../src/auth/session';
import { resetLimiters } from '../src/lib/rate-limit';

// Which addresses exist is asked of real pages in chinese-pages.test.tsx. Here: what is done about it.
const exists = vi.hoisted(() => vi.fn());
vi.mock('@/db/client', () => ({ db: () => ({}) }));
vi.mock('@/lib/page-exists', () => ({ pageExists: (_: unknown, path: string) => exists(path) }));
beforeEach(() => void exists.mockReset().mockReturnValue(true));

/**
 * src/proxy.ts is an OPTIMISATION, not the control. It cannot validate a
 * session - that needs the database. These tests pin the cheap behaviour; the
 * authority is requireAdmin(), and guard 2 in Phase 1 asserts the join.
 */

function request(path: string, cookie?: string): NextRequest {
  const headers = new Headers();
  if (cookie) headers.set('cookie', `${SESSION_COOKIE}=${cookie}`);
  return new NextRequest(new URL(`https://blog.yoursite.example${path}`), { headers });
}

const LONG = 'a'.repeat(43); // the shape of a real 32-byte base64url token

/**
 * ⛔ #139. A refusal is a REWRITE to the ordinary 404 page now, and inside the
 * proxy a rewrite reports status 200 — exactly what a request let through
 * reports. So every assertion here reads which of the two Next was told to do,
 * never the status: asserting 200 for "let through" would pass for a sign-in
 * page that was being refused.
 *
 * ⚠️ What a reader actually receives — 404, and the same bytes as a missing
 * page — is asserted by guard 2 against the running container. That is the
 * only place the rendered response exists.
 */
function refused(response: Response): boolean {
  return response.headers.get('x-middleware-rewrite') === `https://blog.yoursite.example${REFUSED_PATH}`;
}

function letThrough(response: Response): boolean {
  return response.headers.get('x-middleware-next') === '1' && !response.headers.has('x-middleware-rewrite');
}

describe('proxy matcher', () => {
  it('covers the admin tree', () => {
    expect(config.matcher).toContain('/admin/:path*');
  });

  it('covers the admin API tree', () => {
    expect(config.matcher).toContain('/api/admin/:path*');
  });

  it('covers the public pages, so they can be given a cache header', () => {
    expect(config.matcher).toContain('/');
    expect(config.matcher).toContain('/posts/:path*');
  });

  // ⛔ #141. Without this entry the proxy never runs for the stylesheet, Next's
  // default header applies instead, and the `?v=<sha>` in every page's <link>
  // buys nothing - silently, because the page still looks right.
  it('covers the published stylesheet', () => {
    expect(config.matcher).toContain(STYLESHEET_PATH);
  });

  // ⚠️ A matcher that stopped matching would make every test above pass while
  // the proxy ran on nothing at all. ⛔ An exact list, not a count: a count
  // stays green when one entry is swapped for another.
  it('matches nothing outside that exact list', () => {
    expect([...config.matcher].sort()).toEqual(
      ['/', '/archive', '/search', '/post.css', '/posts/:path*', '/tags/:path*', '/categories/:path*', '/folders/:path*', '/zh/:path*', '/admin/:path*', '/api/admin/:path*'].sort(),
    );
  });

  // ⛔ The control that matters more than either. /api/auth/* is how I sign in,
  // enrol and redeem a recovery code, all with no session - a cookie-shape 404
  // in front of it would be a permanent lockout that reads as security.
  it('does NOT cover /api/auth', () => {
    expect(config.matcher.some((m) => m.startsWith('/api/auth'))).toBe(false);
  });
});

describe('admin paths without a plausible cookie', () => {
  // ⛔ 404, not 401 - no reason to confirm the route exists to someone probing.
  it.each(['/admin', '/admin/posts', '/admin/security', '/api/admin/devices'])(
    'refuses %s with no cookie',
    (path) => {
      expect(refused(proxy(request(path)))).toBe(true);
    },
  );

  it('refuses a cookie that is too short to be a token', () => {
    expect(refused(proxy(request('/admin', 'short')))).toBe(true);
  });

  /**
   * ⛔ #139: never an empty body again. A refusal must not answer by itself at
   * all — it hands the request on to be rendered as the missing page.
   */
  it('never answers a refusal itself with an empty 404', () => {
    const response = proxy(request('/admin/posts'));
    expect(response.status).not.toBe(404);
    expect(response.body).toBeNull();
    expect(refused(response)).toBe(true);
  });

  it('the refusal path is private to the App Router, so it can never become a page', () => {
    expect(REFUSED_PATH).toMatch(/^\/_[a-z-]+$/);
  });
});

describe('paths that must stay reachable', () => {
  // The control. If the proxy 404'd these, sign-in would be impossible and the
  // tests above would still pass - a lockout that looks like security.
  it('lets /admin/sign-in through with no cookie', () => {
    expect(letThrough(proxy(request('/admin/sign-in')))).toBe(true);
  });

  it('lets /admin/enrol through with no cookie', () => {
    expect(letThrough(proxy(request('/admin/enrol')))).toBe(true);
  });
});

describe('what the proxy deliberately does NOT do', () => {
  /**
   * ⛔ This is the point of the file. A cookie of the right SHAPE passes here,
   * because the proxy cannot check the database. If this ever returned 404 for
   * a forged-but-well-formed cookie, I would be tempted to treat the proxy as
   * the control - and a matcher change would then silently unguard everything.
   */
  it('allows a well-formed but entirely fake token through', () => {
    expect(letThrough(proxy(request('/admin', LONG)))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// ⛔ The cacheable header on public pages - issue #52
// ---------------------------------------------------------------------------

describe('public pages are cacheable at the edge', () => {
  const cacheControl = (path: string) => proxy(request(path)).headers.get('Cache-Control');

  it('sets s-maxage on the home page and on a post', () => {
    // Without this, force-dynamic makes Next send `no-store`, Cloudflare caches
    // nothing, and surfacesFor() purges a cache that never held anything -
    // with no symptom anywhere.
    expect(cacheControl('/')).toBe(PUBLIC_CACHE_CONTROL);
    expect(cacheControl('/posts/a-post')).toBe(PUBLIC_CACHE_CONTROL);
  });

  it('⚠️ the TTL is one hour, not one year', () => {
    // Pinned as a number. Cloudflare free has no cache-tag purge, so a surface
    // surfacesFor() misses serves stale for exactly one TTL. The currently
    // deployed placeholder home page sends s-maxage=31536000 - a year - which
    // would turn a small surfacesFor bug into a permanent one.
    expect(PUBLIC_EDGE_TTL_SECONDS).toBe(3600);
    expect(PUBLIC_CACHE_CONTROL).toContain('s-maxage=3600');
  });

  it('lets the browser revalidate, so I never see my own stale page', () => {
    expect(PUBLIC_CACHE_CONTROL).toContain('max-age=0');
  });

  // ⛔ THE CONTROL, and the half that matters most. A header applied too widely
  // would cache a signed-in page, or a sign-in challenge, at the edge.
  it('does NOT set it on any admin path', () => {
    for (const path of ['/admin', '/admin/security', '/admin/sign-in', '/admin/posts/new']) {
      expect(cacheControl(path), path).toBeNull();
    }
  });

  it('does NOT set it on any API path', () => {
    for (const path of ['/api/admin/posts', '/api/admin/devices']) {
      expect(cacheControl(path), path).toBeNull();
    }
  });

  it('the predicate agrees, for paths the matcher does not even reach', () => {
    // isCacheablePublicPath is the authority; the matcher is an optimisation,
    // exactly as with the admin 404. Asserted directly so a future matcher
    // change cannot silently widen what gets cached.
    expect(isCacheablePublicPath('/')).toBe(true);
    expect(isCacheablePublicPath('/posts/x')).toBe(true);
    expect(isCacheablePublicPath('/api/health')).toBe(false);
    expect(isCacheablePublicPath('/api/auth/login')).toBe(false);
    expect(isCacheablePublicPath('/admin')).toBe(false);
    expect(isCacheablePublicPath('/_next/static/chunk.js')).toBe(false);
  });

  it('⭐ is an ALLOWLIST, so an unknown path fails CLOSED', () => {
    // The polarity that matters, and the opposite of the paths-ignore rule in
    // CI. A denylist here would fail OPEN - a surface nobody remembered to
    // exclude would be cached, and caching a signed-in page is not recoverable
    // by noticing it later.
    for (const path of ['/anything-new', '/foldersx', '/search', '/admin-ish', '/postsomething', '/tagsomething', '/categoriesx']) {
      expect(isCacheablePublicPath(path), path).toBe(false);
    }
  });

  /** ⭐ #244. Exactly /archive — not anything that starts with it. */
  it('the archive is cacheable, and nothing merely beginning with its name', () => {
    expect(isCacheablePublicPath('/archive')).toBe(true);
    expect(isCacheablePublicPath('/archived')).toBe(false);
    expect(isCacheablePublicPath('/archive/x')).toBe(false);
    expect(config.matcher).toContain('/archive');
  });

  /**
   * ⛔ #305. The sorted copy is its own cache entry (the query is in Cloudflare's key) and
   * nothing purges it, so it must not be held. The plain url is the control: it must be.
   */
  it.each(['/tags', '/categories', '/tags/maths', '/categories/life', '/archive'])(
    '%s is cached, and ?sort=title of it never is',
    (path) => {
      const answer = (url: string) => proxy(new NextRequest(`https://blog.yoursite.example${url}`)).headers.get('cache-control');
      expect(answer(path)).toBe(PUBLIC_CACHE_CONTROL);
      expect(answer(`${path}?sort=title`)).toBe('private, no-store');
    },
  );

  /** ⭐ #242. A category page, the same way as a tag page. */
  it('a category page is cacheable, and the matcher reaches it', () => {
    expect(isCacheablePublicPath('/categories/life')).toBe(true);
    expect(config.matcher).toContain('/categories/:path*');
  });

  /** ⭐ #218. The folder index and a folder page. */
  it('folder pages are cacheable, and the matcher reaches them', () => {
    expect(isCacheablePublicPath('/folders')).toBe(true);
    expect(isCacheablePublicPath('/folders/start-here')).toBe(true);
    expect(config.matcher).toContain('/folders/:path*');
    expect(proxy(request('/folders')).headers.get('cache-control')).toBe(PUBLIC_CACHE_CONTROL);
  });

  /**
   * ⛔ #218. A post read through a folder is NEVER edge-cached — its own cache
   * entry, which no purge reaches. ⭐ Both directions in one place: the bare post
   * keeps the public header, or "never cache posts" would pass this.
   */
  it('a post read through a folder is private, and the same post bare is still public', () => {
    expect(proxy(request('/posts/a-post?folder=start-here')).headers.get('cache-control')).toBe('private, no-store');
    expect(proxy(request('/posts/a-post')).headers.get('cache-control')).toBe(PUBLIC_CACHE_CONTROL);
  });

  /** ⚠️ Narrow on purpose: a shared link with ?utm_source must still be cached, or a busy day reaches MiO's droplet. */
  it('any OTHER query string on a post is still cached', () => {
    expect(proxy(request('/posts/a-post?utm_source=x')).headers.get('cache-control')).toBe(PUBLIC_CACHE_CONTROL);
    // and ?folder= means nothing on a page that is not a post
    expect(proxy(request('/tags/maths?folder=x')).headers.get('cache-control')).toBe(PUBLIC_CACHE_CONTROL);
  });

  /** ⭐ #217. Added deliberately — the allowlist's whole point. */
  it('a tag page is cacheable, and the matcher reaches it', () => {
    expect(isCacheablePublicPath('/tags/sqlite')).toBe(true);
    expect(isCacheablePublicPath('/tags/%E6%95%B0%E5%AD%A6')).toBe(true);
    expect(config.matcher).toContain('/tags/:path*');
  });

  it('isAdminPath covers the whole admin surface', () => {
    expect(isAdminPath('/admin')).toBe(true);
    expect(isAdminPath('/admin/security')).toBe(true);
    expect(isAdminPath('/api/admin/posts')).toBe(true);
    // The control: it must not swallow a public path.
    expect(isAdminPath('/')).toBe(false);
    expect(isAdminPath('/posts/administrivia')).toBe(false);
  });

  it('⛔ still refuses an admin path with no cookie - the cache change broke nothing', () => {
    // The proxy now has two jobs. This asserts the first one still works.
    expect(refused(proxy(request('/admin')))).toBe(true);
    expect(refused(proxy(request('/admin/security')))).toBe(true);
  });
});

/**
 * ⭐ #141. The stylesheet left Next's css pipeline so the editor's preview
 * iframe could name it, and the content-hashed filename went with it. `?v=<sha>`
 * is what replaces it, and this is the header that makes the `?v=` worth having.
 *
 * ⛔ Both answers are asserted. A rule that always granted the long cache would
 * look identical to a correct one here, and would pin a dev build's stylesheet
 * at the edge for a year.
 */
describe('the published stylesheet cache header', () => {
  it('is immutable for a real build sha', () => {
    const response = proxy(request(`${STYLESHEET_PATH}?v=${'a'.repeat(40)}`));
    expect(response.headers.get('Cache-Control')).toBe(STYLESHEET_CACHE_CONTROL);
  });

  // ⛔ The other direction. `unknown` is a dev server or an image not built by
  // image.yml - the builds /api/health refuses to vouch for.
  it('revalidates when the build cannot say what it is', () => {
    const response = proxy(request(`${STYLESHEET_PATH}?v=unknown`));
    expect(response.headers.get('Cache-Control')).toBe(STYLESHEET_UNVERSIONED_CACHE_CONTROL);
  });

  it('revalidates when there is no version at all', () => {
    const response = proxy(request(STYLESHEET_PATH));
    expect(response.headers.get('Cache-Control')).toBe(STYLESHEET_UNVERSIONED_CACHE_CONTROL);
  });

  // ⚠️ The two headers must actually differ, or both tests above pass against a
  // single constant and neither has measured anything.
  it('gives a different answer to each', () => {
    expect(STYLESHEET_CACHE_CONTROL).not.toBe(STYLESHEET_UNVERSIONED_CACHE_CONTROL);
  });

  /*
   * ⛔ I wrote a fourth test here - "it is not given the public page header" -
   * and deleting the stylesheet branch entirely left it GREEN. `/post.css` is
   * neither `/` nor `/posts/...`, so isCacheablePublicPath() can never match it
   * and the assertion had no way to fail. Unreachable defensive code cannot be
   * tested, so it is not defence, it is decoration - the same finding this file
   * already records about the three denylist lines in the proxy.
   */
});

describe('isBuildSha', () => {
  /**
   * ⛔ THE SHORT SHA IS THE ONE THAT MATTERS. `image.yml` passes
   * `GIT_SHA=$(git rev-parse --short HEAD)`, which is why the live site's
   * /api/health says `commit: "2e2807e"`.
   *
   * ⚠️ I wrote this the other way round first - 40 characters only - and
   * "verified" it against a production build I had started with a full sha I
   * typed myself. It passed, and in the real image it would have rejected every
   * build and granted the long cache exactly never, invisibly.
   */
  it('accepts the short sha image.yml actually passes', () => {
    expect(isBuildSha('2e2807e')).toBe(true);
  });

  it('accepts a full sha too', () => {
    expect(isBuildSha('2e2807e9d062717adde21fd83abf566f631fd69c')).toBe(true);
  });

  // ⛔ The other direction, which is the half that protects the edge: a build
  // that cannot say what it is must not be cached for a year.
  it.each(['unknown', '', '2e2807', 'ZZ2807e', 'not-a-sha', null])('rejects %o', (value) => {
    expect(isBuildSha(value)).toBe(false);
  });

  /**
   * ⭐ Tied to the build rather than to my memory of it. If image.yml ever
   * passes something else, this is what notices - the header it controls is
   * invisible from the page.
   */
  it('matches what image.yml passes as GIT_SHA', () => {
    const workflow = readFileSync('.github/workflows/image.yml', 'utf8');
    expect(workflow).toMatch(/GIT_SHA=\$\{\{\s*steps\.meta\.outputs\.sha_short\s*\}\}/);
    expect(workflow).toMatch(/sha_short=\$\(git rev-parse --short HEAD\)/);
  });
});

/** ⭐ #348. The Chinese pages are held at the edge like the English ones, and no others are. */
describe('/zh', () => {
  const header = (path: string) => proxy(request(path)).headers.get('Cache-Control');
  it.each(['/zh', '/zh/archive', '/zh/posts/a', '/zh/tags', '/zh/tags/a', '/zh/categories/a', '/zh/folders', '/zh/folders/a'])('%s is cacheable', (path) => {
    expect(header(path)).toBe(PUBLIC_CACHE_CONTROL);
  });
  it.each(['/zh/search', '/zhx', '/zh/nothing', '/zh/admin', '/zh/zh'])('%s is not', (path) => {
    expect(header(path)).toBeNull();
  });
  it('and a post through a folder, or a sorted list, is refused out loud', () => {
    expect(header('/zh/posts/a?folder=b')).toBe('private, no-store');
    expect(header('/zh/archive?sort=title')).toBe('private, no-store');
  });
});

describe('⭐ #275: an address with nothing behind it', () => {
  const missing = () => exists.mockReturnValue(false);
  const target = (response: Response) => response.headers.get('x-middleware-rewrite')?.replace('https://blog.yoursite.example', '');

  it('⛔ gets the very page a refused admin address gets', () => {
    missing();
    for (const path of ['/posts/nope', '/tags/nope', '/folders']) expect(refused(proxy(request(path))), path).toBe(true);
    expect(refused(proxy(request('/admin/posts')))).toBe(true);
  });

  it('gets the Chinese one under /zh, told to be a 404', () => {
    missing();
    for (const path of ['/zh', '/zh/posts/nope', '/zh/nope', '/zh/search']) {
      const response = proxy(request(path));
      expect([target(response), response.status], path).toEqual([MISSING_IN_CHINESE, 404]);
    }
  });

  it('⛔ and one that is there is let through', () => {
    for (const path of ['/', '/posts/yes', '/zh', '/zh/posts/yes', '/zh/search']) expect(letThrough(proxy(request(path))), path).toBe(true);
    expect(exists).toHaveBeenCalledWith('/zh/posts/yes');
  });

  it('⛔ is let through when the database cannot be asked: the page answers for itself', () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    exists.mockImplementation(() => {
      throw new Error('database is locked');
    });
    expect(letThrough(proxy(request('/posts/yes')))).toBe(true);
    expect(said.mock.calls.join()).toContain('database is locked');
    said.mockRestore();
  });

  it('is not asked about the admin, the stylesheet, or a POST', () => {
    missing();
    proxy(request('/admin/posts', LONG));
    proxy(request(STYLESHEET_PATH));
    expect(letThrough(proxy(new NextRequest('https://blog.yoursite.example/posts/x', { method: 'POST' })))).toBe(true);
    expect(exists).not.toHaveBeenCalled();
  });
});

/** ⭐ #379. Through the proxy itself: `search` had a limit for two months and nothing asked it. */
describe('searching is limited', () => {
  beforeEach(() => resetLimiters());
  const search = (path: string, ip = '203.0.113.7') => proxy(new NextRequest(`https://blog.yoursite.example${path}`, { headers: { 'cf-connecting-ip': ip } }));
  const thirty = (path: string) => Array.from({ length: 30 }, () => search(path).status);

  it('⛔ thirty in a minute get their results, and the next one gets a 429 that says when', async () => {
    expect(new Set(thirty('/search?q=a'))).toEqual(new Set([200]));
    const refused = search('/search?q=a');
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(refused.headers.get('cache-control')).toBe('no-store');
    expect(await refused.text()).toMatch(/Try again in \d+ seconds/);
  });

  it('⛔ somebody else is still served', () => {
    thirty('/search?q=a');
    expect(search('/search?q=a', '198.51.100.9').status).toBe(200);
  });

  it('the Chinese search is the same allowance, refused in Chinese', async () => {
    thirty('/search?q=a');
    const refused = search('/zh/search?q=a');
    expect(refused.status).toBe(429);
    expect(await refused.text()).toContain('秒后重试');
  });

  it('the empty form is not a search, and neither is reading', () => {
    thirty('/search?q=a');
    for (const path of ['/search', '/', '/posts/x']) expect(search(path).status, path).not.toBe(429);
  });

  it('⛔ the proxy is really run for it', () => {
    expect(config.matcher).toContain('/search');
    expect(config.matcher).toContain('/zh/:path*');
  });
});
