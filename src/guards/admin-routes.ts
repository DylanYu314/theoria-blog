import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';

/**
 * ⭐ GUARD 2 — admin-routes-are-guarded. Two halves, because both halves
 * passing separately is not the join passing.
 *
 *   STATIC   every file under the admin trees, and every 'use server' module,
 *            imports requireAdmin - or sits on an explicit allowlist
 *   DYNAMIC  every enumerated path, hit unauthenticated, answers 404 or 401
 *
 * ⚠️ Neither half is sufficient. "The module imports the function" is not "the
 * function was called" - an early return above the call is invisible to a
 * grep. And a route that 404s today might 404 because of the proxy, which
 * src/proxy.ts itself says is an optimisation and not the control.
 *
 * ⛔ THE STATIC HALF'S CONTROL: the enumeration must find at least N files. A
 * glob that stops matching - a renamed directory, a moved route group - is
 * indistinguishable from an app with no admin routes at all, and both produce
 * a green run.
 *
 * This file is the enumeration and the static verdict, as pure functions, so
 * they are tested rather than only executed inside CI.
 */

export const ADMIN_TREES = ['src/app/(admin)', 'src/app/api/admin'];

/**
 * ⛔ An EXPLICIT allowlist, each entry with the reason it is safe. Never a
 * pattern: a pattern silently absorbs the next file someone adds beside it.
 */
export const ALLOWLIST: Record<string, string> = {
  'src/app/(admin)/admin/layout.tsx':
    'presentation only - no data, no database, and it renders for a logged-out 404 too',
  'src/app/(admin)/admin/not-found.tsx':
    'the 404 a refused request gets. No data, and only the public menu: it is shown to exactly the people requireAdmin turned away',
  'src/app/(admin)/admin/sign-in/page.tsx':
    'the way in. It MUST be reachable logged out, or there is no way to authenticate',
  'src/app/(admin)/admin/enrol/page.tsx':
    'first-passkey enrolment. Guarded by the enrolment token AND by zero credentials existing (lock 2 of 4), not by a session - there is no session yet',
};

/** Files that must import requireAdmin: the trees, minus the allowlist. */
export function adminFiles(trees: string[] = ADMIN_TREES): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return; // a tree that does not exist yet is caught by the count control
    }
    for (const entry of entries) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(entry)) out.push(path.split(sep).join('/'));
    }
  };
  for (const tree of trees) walk(tree);
  return out.sort();
}

/** Every module marked 'use server', wherever it lives. */
export function serverActionFiles(root = 'src'): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(entry)) {
        const source = readFileSync(path, 'utf8');
        // Only the directive at the top of the file, not the words in a comment.
        if (/^\s*['"]use server['"]/.test(source)) out.push(path.split(sep).join('/'));
      }
    }
  };
  walk(root);
  return out.sort();
}

export function callsRequireAdmin(file: string): boolean {
  const source = readFileSync(file, 'utf8');
  // Stripped of comments, so the line explaining the rule is not the evidence.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  return /\brequire(Elevated)?Admin\s*\(/.test(code);
}

export interface StaticFinding {
  file: string;
  detail: string;
}

export interface StaticVerdict {
  ok: boolean;
  findings: StaticFinding[];
  /** Files that were checked and passed - the evidence the scan ran. */
  guarded: string[];
  allowlisted: string[];
}

export function checkAdminModules(
  files: string[],
  allowlist: Record<string, string> = ALLOWLIST,
): StaticVerdict {
  const findings: StaticFinding[] = [];
  const guarded: string[] = [];
  const allowlisted: string[] = [];

  for (const file of files) {
    if (file in allowlist) {
      allowlisted.push(file);
      continue;
    }
    if (callsRequireAdmin(file)) guarded.push(file);
    else findings.push({ file, detail: 'does not call requireAdmin() and is not allowlisted' });
  }

  return { ok: findings.length === 0, findings, guarded, allowlisted };
}

/**
 * The URL a route file serves, so the dynamic half tests the same set the
 * static half enumerated rather than a hand-maintained second list.
 *
 * ⚠️ A hand-maintained list is how a route gets added and tested by nobody.
 */
export function routePathFor(file: string): string | null {
  if (!/\/(page|route)\.tsx?$/.test(file)) return null;

  return (
    '/' +
    file
      .replace(/^src\/app\//, '')
      .replace(/\/(page|route)\.tsx?$/, '')
      // Route groups such as (admin) are organisational and not in the URL.
      .split('/')
      .filter((segment) => !/^\(.*\)$/.test(segment))
      .join('/')
  );
}

export function adminRoutePaths(files: string[]): string[] {
  return [...new Set(files.map(routePathFor).filter((p): p is string => p !== null))].sort();
}

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

/**
 * ⭐ The methods a route handler actually exports.
 *
 * ⛔ Without this the guard measures nothing on an API route. /api/admin/posts
 * exports only POST, so a GET with a well-formed cookie sails past the proxy
 * and Next answers 405 Method Not Allowed - which means requireAdmin() was
 * never reached. A 405 is "wrong verb", not "not allowed", and reading it as a
 * refusal is how a route gets probed by nobody.
 *
 * Found on this guard's first run against a real container: both API routes
 * reported 405 and I had been about to call them guarded.
 *
 * A page (page.tsx) is always GET.
 */
export function methodsFor(file: string): HttpMethod[] {
  if (/\/page\.tsx?$/.test(file)) return ['GET'];

  const source = readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

  const found = HTTP_METHODS.filter((method) =>
    new RegExp(`export\\s+(?:async\\s+)?function\\s+${method}\\b`).test(source),
  );
  return found.length > 0 ? found : ['GET'];
}

export interface RouteTarget {
  path: string;
  method: HttpMethod;
  file: string;
}

/** One target per route, using a verb that route really implements. */
export function adminRouteTargets(files: string[]): RouteTarget[] {
  const targets: RouteTarget[] = [];
  for (const file of files) {
    const path = routePathFor(file);
    if (path === null) continue;
    // The first declared method is enough: requireAdmin() is called by every
    // handler in the file, and guard 2's static half is what asserts that.
    targets.push({ path, method: methodsFor(file)[0]!, file });
  }
  return targets.sort((a, b) => a.path.localeCompare(b.path));
}

// ---------------------------------------------------------------------------
// The dynamic half
// ---------------------------------------------------------------------------

/**
 * ⭐ Routes that MUST stay reachable with no session, and why. Without this
 * list the guard would be satisfied by an app I can never log into - a lockout
 * that reads as perfect security.
 */
export const PUBLIC_ADMIN_PATHS: Record<string, string> = {
  '/admin/sign-in': 'the only way in. If this 404s, I am locked out of my own blog',
};

/**
 * ⚠️ /admin/enrol is deliberately NOT in either list. It answers 200 while zero
 * credentials exist and 404 forever afterwards, so its correct status depends
 * on the database rather than on the code - and a guard that asserted one of
 * them would fail on a healthy site half the time.
 *
 * The transition itself is lock 2 of four and is covered, with its control, by
 * tests/auth-single-user.test.ts. Here it is only asserted not to be a server
 * error, and its status is printed.
 */
export const CONDITIONAL_ADMIN_PATHS = ['/admin/enrol'];

export interface Probe {
  path: string;
  /** No cookie at all. */
  anonymous: number;
  /**
   * ⭐ A syntactically plausible but bogus session cookie.
   *
   * ⛔ This is the probe that matters. With no cookie, src/proxy.ts 404s on
   * cookie SHAPE alone - so an anonymous 404 proves the proxy works and says
   * nothing about requireAdmin(). The proxy's own comment calls itself an
   * optimisation and not the control. A well-formed cookie sails past it, so a
   * 404 here is requireAdmin() refusing, which is the authority.
   */
  bogusCookie: number;
}

export interface DynamicFinding {
  path: string;
  detail: string;
}

export interface DynamicVerdict {
  ok: boolean;
  findings: DynamicFinding[];
  refused: string[];
  reachable: string[];
}

const REFUSED = new Set([401, 404]);

export function checkAdminResponses(
  probes: Probe[],
  publicPaths: Record<string, string> = PUBLIC_ADMIN_PATHS,
  conditional: string[] = CONDITIONAL_ADMIN_PATHS,
): DynamicVerdict {
  const findings: DynamicFinding[] = [];
  const refused: string[] = [];
  const reachable: string[] = [];

  for (const probe of probes) {
    if (conditional.includes(probe.path)) continue;

    if (probe.path in publicPaths) {
      // ⛔ THE CONTROL. A guard that only asserted refusal would pass perfectly
      // against a site with no way to sign in.
      if (probe.anonymous === 200) reachable.push(probe.path);
      else {
        findings.push({
          path: probe.path,
          detail: `must be reachable with no session (${publicPaths[probe.path]}) but returned ${probe.anonymous}`,
        });
      }
      continue;
    }

    if (!REFUSED.has(probe.anonymous)) {
      findings.push({
        path: probe.path,
        detail: `anonymous request returned ${probe.anonymous}, expected 401 or 404`,
      });
      continue;
    }

    if (!REFUSED.has(probe.bogusCookie)) {
      findings.push({
        path: probe.path,
        detail:
          `returned ${probe.bogusCookie} for a well-formed but invalid session cookie. ` +
          'The anonymous 404 was the proxy refusing on cookie shape; this probe is the one ' +
          'that exercises requireAdmin(), and the proxy is explicitly not the control',
      });
      continue;
    }

    refused.push(probe.path);
  }

  return { ok: findings.length === 0, findings, refused, reachable };
}

/**
 * ⛔ #139. A refused admin page must be BYTE-FOR-BYTE a missing page.
 *
 * The proxy used to answer with an empty 404 while every other 404 on the site
 * is a page — so the 0 bytes told anyone probing which paths were admin paths,
 * and gave me a blank screen I could not tell from a broken deploy. Status alone
 * could never have seen it: both were 404.
 *
 * ⭐ Compared against a genuinely missing path fetched in the same run, never
 * against a stored copy, so a change to the 404 page cannot make this go stale.
 *
 * ⛔ TWO CONTROLS, because "they match" passes for a server that answers every
 * request with the same bytes: the missing page must have a body at all, and the
 * sign-in page must DIFFER from it — proof the comparison can tell two pages apart.
 */
export interface RefusalBodies {
  missing: string;
  signIn: string;
  refusals: { path: string; body: string }[];
}

export function checkRefusalBodies({ missing, signIn, refusals }: RefusalBodies): DynamicVerdict {
  const findings: DynamicFinding[] = [];

  if (missing.length === 0) {
    findings.push({ path: '(missing page)', detail: 'the control 404 has an empty body, so a match would mean nothing' });
  }
  if (signIn === missing) {
    findings.push({
      path: '/admin/sign-in',
      detail: 'is identical to the missing page, so the comparison cannot tell two pages apart',
    });
  }
  if (refusals.length === 0) {
    findings.push({ path: '(refusals)', detail: 'no refused page was compared - an empty set passes everything' });
  }

  const refused: string[] = [];
  for (const { path, body } of refusals) {
    if (body === missing) refused.push(path);
    else {
      findings.push({
        path,
        detail: `refused with ${body.length} bytes; a missing page is ${missing.length}. A refusal must be indistinguishable from a missing page`,
      });
    }
  }

  return { ok: findings.length === 0, findings, refused, reachable: [] };
}
