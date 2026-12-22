import { describe, expect, it } from 'vitest';
import {
  MIN_KNOWN_ROUTES,
  SENTINEL_ROUTES,
  checkBuiltManifest,
  devRouteFiles,
  devRoutePathFor,
} from '../src/guards/dev-routes';

/**
 * ⭐ Guard 5 (#101). The dev sign-in route signs a browser in with no
 * authentication, so "it is not in the production build" has to be proved
 * rather than commented.
 *
 * ⚠️ Every case below asserts findings.length, not just `ok`. A fixture that
 * trips two rules at once would let me delete either and stay green - the
 * overlapping-fixtures trap that has hidden two real bugs in this repo.
 */

/** A healthy manifest: ≥ MIN_KNOWN_ROUTES, both sentinels, no dev route. */
function healthyManifest(): Record<string, string> {
  const urls = [
    '/',
    '/admin',
    '/admin/posts',
    '/admin/posts/new',
    '/admin/security',
    '/admin/sign-in',
    '/api/admin/posts',
    '/api/auth/login',
    '/api/health',
    '/posts/[slug]',
    '/icon.svg',
    '/_not-found',
  ];
  expect(urls.length).toBeGreaterThanOrEqual(MIN_KNOWN_ROUTES);
  return Object.fromEntries(urls.map((u) => [`${u}/page`, u]));
}

const DEV_FILE = 'src/app/dev-sign-in/route.dev.ts';

describe('devRoutePathFor', () => {
  it('turns a dev route file into the URL it would serve', () => {
    expect(devRoutePathFor(DEV_FILE)).toBe('/dev-sign-in');
  });

  it('drops route groups, which are organisational and not in the URL', () => {
    expect(devRoutePathFor('src/app/(admin)/back-door/route.dev.ts')).toBe('/back-door');
  });
});

describe('devRouteFiles', () => {
  it('⛔ finds the real dev route in the real tree', () => {
    // Against the source tree, not a fixture: if this file is ever renamed so
    // the scan stops seeing it, every "no dev route leaked" result below
    // becomes vacuous and this is what says so.
    expect(devRouteFiles()).toContain(DEV_FILE);
  });
});

describe('checkBuiltManifest', () => {
  it('passes on a real build with the dev route excluded', () => {
    const verdict = checkBuiltManifest(healthyManifest(), [DEV_FILE]);
    expect(verdict.findings).toEqual([]);
    expect(verdict.ok).toBe(true);
    // ⭐ The evidence, not just the verdict: it knew what to look for.
    expect(verdict.devRoutesChecked).toEqual(['/dev-sign-in']);
    expect(verdict.manifestRouteCount).toBeGreaterThanOrEqual(MIN_KNOWN_ROUTES);
  });

  it('⛔ THE RULE — fails when the dev route is in the build', () => {
    const manifest = { ...healthyManifest(), '/dev-sign-in/route': '/dev-sign-in' };
    const verdict = checkBuiltManifest(manifest, [DEV_FILE]);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings).toHaveLength(1);
    expect(verdict.findings[0]).toContain('/dev-sign-in is in the production build');
  });

  it('⛔ CONTROL 1 — a tree with no dev route files proves nothing, and says so', () => {
    // The manifest is healthy, so this fixture can only trip control 1.
    const verdict = checkBuiltManifest(healthyManifest(), []);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings).toHaveLength(1);
    expect(verdict.findings[0]).toContain('proves nothing');
  });

  it('⛔ CONTROL 2 — an unreadably small manifest is a failure, not a clean result', () => {
    // ⚠️ minKnown is raised rather than the manifest shrunk, so the sentinels
    // are still present and control 3 stays quiet. A three-route fixture would
    // trip both and neither would be tested.
    const verdict = checkBuiltManifest(healthyManifest(), [DEV_FILE], SENTINEL_ROUTES, 50);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings).toHaveLength(1);
    expect(verdict.findings[0]).toContain('fewer than the 50');
  });

  it('⛔ CONTROL 3 — a manifest missing a sentinel means the comparison is wrong', () => {
    const manifest = healthyManifest();
    delete manifest['/api/health/page'];
    const verdict = checkBuiltManifest(manifest, [DEV_FILE]);
    expect(verdict.ok).toBe(false);
    expect(verdict.findings).toHaveLength(1);
    expect(verdict.findings[0]).toContain('/api/health');
  });

  it('⚠️ an empty manifest fails loudly rather than reporting no dev routes', () => {
    // The emptiness trap in person: {} contains no dev route, and that is the
    // least informative way of being right.
    const verdict = checkBuiltManifest({}, [DEV_FILE]);
    expect(verdict.ok).toBe(false);
    // Both the count control and every sentinel, which is correct here.
    expect(verdict.findings.length).toBeGreaterThanOrEqual(1 + SENTINEL_ROUTES.length);
  });
});
