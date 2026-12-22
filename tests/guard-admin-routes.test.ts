import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ALLOWLIST,
  CONDITIONAL_ADMIN_PATHS,
  PUBLIC_ADMIN_PATHS,
  adminFiles,
  adminRouteTargets,
  callsRequireAdmin,
  checkAdminModules,
  checkAdminResponses,
  checkRefusalBodies,
  methodsFor,
  routePathFor,
  serverActionFiles,
} from '../src/guards/admin-routes';
import type { Probe } from '../src/guards/admin-routes';

/**
 * ⭐ Guard 2 — admin-routes-are-guarded. Two halves, because both halves
 * passing separately is not the join passing.
 *
 * This file covers the static half and the verdict logic. The dynamic half runs
 * against the container in image.yml, and asserts its own wiring below.
 */

const files = [...new Set([...adminFiles(), ...serverActionFiles()])].sort();

describe('the enumeration', () => {
  /**
   * ⛔ THE CONTROL, and the most important assertion in this file. A glob that
   * stops matching - a renamed directory, a moved route group - finds nothing,
   * and "every admin file imports requireAdmin" becomes trivially true. That is
   * indistinguishable from an app with no admin routes at all.
   */
  it('finds at least 8 files', () => {
    expect(files.length).toBeGreaterThanOrEqual(8);
  });

  it('finds the specific files I know exist', () => {
    // A count can be satisfied by finding the wrong eight things.
    for (const file of [
      'src/app/(admin)/admin/(signed-in)/page.tsx',
      'src/app/(admin)/admin/(signed-in)/security/page.tsx',
      'src/app/api/admin/devices/route.ts',
      'src/app/api/admin/posts/route.ts',
    ]) {
      expect(files).toContain(file);
    }
  });

  it('finds every "use server" module', () => {
    // ⚠️ A Server Action can live anywhere, which is exactly why Next warns that
    // moving one silently removes proxy coverage.
    expect(serverActionFiles()).toContain('src/app/(admin)/admin/(signed-in)/posts/actions.ts');
  });

  it('does not count a file that merely mentions "use server" in prose', () => {
    // The directive is only a directive at the top of the file.
    expect(serverActionFiles()).not.toContain('src/guards/admin-routes.ts');
  });
});

describe('the static half', () => {
  it('⛔ every admin module calls requireAdmin or is allowlisted', () => {
    const verdict = checkAdminModules(files);
    expect(verdict.findings).toEqual([]);
    expect(verdict.ok).toBe(true);
  });

  it('most of them are actually guarded, not merely allowlisted', () => {
    // ⚠️ An allowlist that grew to cover everything would satisfy the assertion
    // above while guarding nothing.
    const verdict = checkAdminModules(files);
    expect(verdict.guarded.length).toBeGreaterThan(verdict.allowlisted.length);
  });

  it('detects a module that does not call it', () => {
    const verdict = checkAdminModules(['src/app/(admin)/admin/layout.tsx'], {});
    expect(verdict.ok).toBe(false);
    expect(verdict.findings[0]!.file).toBe('src/app/(admin)/admin/layout.tsx');
  });

  it('⛔ the allowlist is load-bearing, not decorative', () => {
    // With no allowlist, the files listed must FAIL. If they passed, the
    // allowlist would be protecting nothing and could be deleted.
    const verdict = checkAdminModules(files, {});
    expect(verdict.findings.map((f) => f.file)).toEqual(Object.keys(ALLOWLIST).sort());
  });

  it('every allowlist entry says WHY', () => {
    // An allowlist without reasons becomes a place to put anything awkward.
    for (const [file, reason] of Object.entries(ALLOWLIST)) {
      expect(reason.length, `${file} has no reason`).toBeGreaterThan(30);
    }
  });

  it('ignores the comment that explains the rule', () => {
    // ⚠️ Two scans in #38 matched their own documentation. callsRequireAdmin
    // strips comments; this pins that.
    expect(callsRequireAdmin('src/app/(admin)/admin/sign-in/page.tsx')).toBe(false);
    expect(callsRequireAdmin('src/app/(admin)/admin/(signed-in)/page.tsx')).toBe(true);
  });
});

describe('route paths', () => {
  it('strips route groups, which are not in the URL', () => {
    expect(routePathFor('src/app/(admin)/admin/(signed-in)/security/page.tsx')).toBe('/admin/security');
    expect(routePathFor('src/app/(public)/posts/[slug]/page.tsx')).toBe('/posts/[slug]');
  });

  it('maps a route handler to its path', () => {
    expect(routePathFor('src/app/api/admin/devices/route.ts')).toBe('/api/admin/devices');
  });

  it('is null for a module that is not a route', () => {
    expect(routePathFor('src/app/(admin)/admin/(signed-in)/posts/actions.ts')).toBeNull();
    expect(routePathFor('src/app/(admin)/admin/layout.tsx')).toBeNull();
  });
});

describe('⛔ the verb a route actually implements', () => {
  /**
   * The bug this whole block exists for. On guard 2's first run against a real
   * container, both API routes answered 405 to a GET with a well-formed cookie -
   * "wrong verb", not "not allowed" - so requireAdmin() was never reached and I
   * had been about to record them as guarded.
   */
  it('finds POST on the publish route', () => {
    expect(methodsFor('src/app/api/admin/posts/route.ts')).toEqual(['POST']);
  });

  it('finds both verbs on the devices route', () => {
    expect(methodsFor('src/app/api/admin/devices/route.ts')).toEqual(['POST', 'DELETE']);
  });

  it('treats a page as GET', () => {
    expect(methodsFor('src/app/(admin)/admin/(signed-in)/security/page.tsx')).toEqual(['GET']);
  });

  it('probes every API route with a verb it implements, never GET', () => {
    const targets = adminRouteTargets(files);
    const apiTargets = targets.filter((t) => t.path.startsWith('/api/'));
    expect(apiTargets.length).toBeGreaterThanOrEqual(2);
    for (const target of apiTargets) expect(target.method).not.toBe('GET');
  });
});

// ---------------------------------------------------------------------------
// The dynamic verdict
// ---------------------------------------------------------------------------

const probe = (path: string, anonymous: number, bogusCookie: number): Probe => ({
  path,
  anonymous,
  bogusCookie,
});

describe('the dynamic half', () => {
  it('⛔ passes when guarded routes refuse and sign-in is reachable - the control', () => {
    const verdict = checkAdminResponses([
      probe('/admin', 404, 404),
      probe('/admin/security', 404, 404),
      probe('/admin/sign-in', 200, 200),
    ]);
    expect(verdict.findings).toEqual([]);
    expect(verdict.refused).toEqual(['/admin', '/admin/security']);
    expect(verdict.reachable).toEqual(['/admin/sign-in']);
  });

  it('fails when a guarded route answers 200 anonymously', () => {
    const verdict = checkAdminResponses([probe('/admin', 200, 200)]);
    expect(verdict.ok).toBe(false);
  });

  /**
   * ⭐ THE ASSERTION THAT MAKES THE SECOND PROBE WORTH MAKING.
   *
   * With no cookie, src/proxy.ts 404s on cookie SHAPE alone. So an anonymous
   * 404 proves the proxy works and says nothing about requireAdmin() - and the
   * proxy's own comment calls itself an optimisation, not the control.
   */
  it('⛔ fails when the anonymous request is refused but a well-formed cookie is not', () => {
    const verdict = checkAdminResponses([probe('/admin/security', 404, 200)]);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings[0]!.detail).toContain('requireAdmin');
  });

  it('⛔ fails on a 405, which is "wrong verb" and not a refusal', () => {
    const verdict = checkAdminResponses([probe('/api/admin/posts', 404, 405)]);
    expect(verdict.ok).toBe(false);
  });

  it('accepts 401 as well as 404', () => {
    expect(checkAdminResponses([probe('/admin', 401, 401)]).ok).toBe(true);
  });

  /**
   * ⛔ THE OTHER DIRECTION. A guard that only asserted refusal would pass
   * perfectly against a site I can never sign in to - a lockout that reads as
   * security.
   */
  it('fails when sign-in is NOT reachable', () => {
    const verdict = checkAdminResponses([probe('/admin/sign-in', 404, 404)]);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings[0]!.detail).toContain('locked out');
  });

  it('every public path says why it must stay reachable', () => {
    for (const [path, reason] of Object.entries(PUBLIC_ADMIN_PATHS)) {
      expect(reason.length, `${path} has no reason`).toBeGreaterThan(20);
    }
  });

  it('⚠️ skips a conditional path rather than guessing its correct status', () => {
    // /admin/enrol is 200 while zero credentials exist and 404 forever after,
    // so its correct status depends on the database, not the code. The
    // transition is lock 2 and is covered by tests/auth-single-user.test.ts.
    expect(CONDITIONAL_ADMIN_PATHS).toContain('/admin/enrol');
    expect(checkAdminResponses([probe('/admin/enrol', 200, 200)]).ok).toBe(true);
    expect(checkAdminResponses([probe('/admin/enrol', 404, 404)]).ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// ⭐ The guard has to actually run somewhere
// ---------------------------------------------------------------------------

describe('guard 2 is wired into CI', () => {
  const workflow = readFileSync('.github/workflows/image.yml', 'utf8');

  it('image.yml invokes the guard', () => {
    // A guard that never runs is indistinguishable from one that always passes.
    expect(workflow).toContain('src/guards/cli-admin-routes.ts');
  });

  it('⛔ the container is still running when it does', () => {
    const guardStep = workflow.indexOf('guard 2 - every admin route');
    const teardown = workflow.indexOf('stop the probe container');
    expect(guardStep).toBeGreaterThan(-1);
    expect(teardown).toBeGreaterThan(guardStep);
    expect(workflow.slice(0, guardStep)).not.toMatch(/docker\s+rm\b/);
  });
});

describe('#139: a refused admin page is byte-for-byte a missing page', () => {
  const MISSING = '<html><title>404: This page could not be found.</title></html>';
  const SIGN_IN = '<html><title>Admin</title><form>sign in</form></html>';

  it('passes when every refusal is the missing page', () => {
    const verdict = checkRefusalBodies({
      missing: MISSING,
      signIn: SIGN_IN,
      refusals: [{ path: '/admin', body: MISSING }, { path: '/admin/posts', body: MISSING }],
    });
    expect(verdict.ok).toBe(true);
    expect(verdict.refused).toEqual(['/admin', '/admin/posts']);
  });

  /** ⛔ The bug itself: what the proxy used to answer. */
  it('FAILS an empty refusal, naming the path and both sizes', () => {
    const verdict = checkRefusalBodies({
      missing: MISSING,
      signIn: SIGN_IN,
      refusals: [{ path: '/admin', body: MISSING }, { path: '/admin/posts', body: '' }],
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.findings).toEqual([
      { path: '/admin/posts', detail: expect.stringContaining(`refused with 0 bytes; a missing page is ${MISSING.length}`) },
    ]);
  });

  /**
   * ⛔ The controls. Each one alone makes "they match" meaningless, so each is
   * asserted to fail the verdict ON ITS OWN, with every refusal matching.
   */
  it('FAILS when the sign-in page is the same bytes as the missing page', () => {
    const verdict = checkRefusalBodies({ missing: MISSING, signIn: MISSING, refusals: [{ path: '/admin', body: MISSING }] });
    expect(verdict.ok).toBe(false);
    expect(verdict.findings.map((f) => f.path)).toEqual(['/admin/sign-in']);
  });

  it('FAILS when the missing page itself is empty', () => {
    const verdict = checkRefusalBodies({ missing: '', signIn: SIGN_IN, refusals: [{ path: '/admin', body: '' }] });
    expect(verdict.ok).toBe(false);
    expect(verdict.findings.map((f) => f.path)).toEqual(['(missing page)']);
  });

  it('FAILS when nothing was compared at all', () => {
    const verdict = checkRefusalBodies({ missing: MISSING, signIn: SIGN_IN, refusals: [] });
    expect(verdict.ok).toBe(false);
    expect(verdict.findings.map((f) => f.path)).toEqual(['(refusals)']);
  });

  it('is wired into the guard that image.yml runs, and decides its exit', () => {
    const cli = readFileSync('src/guards/cli-admin-routes.ts', 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(cli).toMatch(/const bodyVerdict = checkRefusalBodies\(/);
    expect(cli).toMatch(/if \(![^)]*\|\| !bodyVerdict\.ok\)/);
  });
});
