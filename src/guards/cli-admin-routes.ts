import {
  ADMIN_TREES,
  CONDITIONAL_ADMIN_PATHS,
  adminFiles,
  adminRouteTargets,
  checkAdminModules,
  checkAdminResponses,
  checkRefusalBodies,
  PUBLIC_ADMIN_PATHS,
  serverActionFiles,
} from './admin-routes';
import type { HttpMethod, Probe } from './admin-routes';

/**
 * ⭐ Guard 2, both halves, against a running container.
 *
 *   BASE_URL=http://127.0.0.1:3000 npx tsx src/guards/cli-admin-routes.ts
 *
 * ⚠️ The static half also runs in vitest. It runs again here so the two halves
 * report together against ONE enumeration - the whole point of guard 2 is that
 * both halves passing separately is not the join passing, and two separately
 * green files are exactly that failure wearing a disguise.
 */

const BASE_URL = (process.env.BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
const SESSION_COOKIE = '__Host-blog_session';

/**
 * ⛔ A well-formed cookie that is not a real session: 43 base64url characters,
 * the exact shape src/proxy.ts checks for. It gets past the proxy, so what
 * answers is requireAdmin().
 */
const BOGUS = 'z'.repeat(43);

/** ⚠️ Minimum expected file count - the static half's control. */
const MINIMUM_FILES = 8;

async function status(path: string, method: HttpMethod, cookie?: string): Promise<number> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = `${SESSION_COOKIE}=${cookie}`;
  if (method !== 'GET') headers['content-type'] = 'application/json';

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: method === 'GET' ? undefined : '{}',
    redirect: 'manual',
  });
  return response.status;
}

async function body(path: string): Promise<string> {
  const response = await fetch(`${BASE_URL}${path}`, { redirect: 'manual' });
  return response.text();
}

async function main() {
  const files = [...new Set([...adminFiles(), ...serverActionFiles()])].sort();

  console.log('guard 2 - admin-routes-are-guarded');
  console.log(`  base url  ${BASE_URL}`);
  console.log(`  trees     ${ADMIN_TREES.join(', ')}`);
  console.log(`  files     ${files.length}`);
  console.log('');

  /**
   * ⛔ THE STATIC HALF'S CONTROL, before anything else. A glob that stopped
   * matching - a renamed directory, a moved route group - finds nothing, and
   * "every admin file imports requireAdmin" is then trivially true. That is
   * indistinguishable from an app with no admin routes.
   */
  if (files.length < MINIMUM_FILES) {
    console.error(
      `FAIL enumeration found only ${files.length} files, expected at least ${MINIMUM_FILES}.\n` +
        '     The scan is broken, not the app - a guard that enumerates nothing passes everything.',
    );
    process.exit(1);
  }

  const staticVerdict = checkAdminModules(files);
  console.log('  STATIC');
  for (const file of staticVerdict.guarded) console.log(`    PASS  ${file}`);
  for (const file of staticVerdict.allowlisted) console.log(`    ALLOW ${file}`);
  for (const finding of staticVerdict.findings) console.log(`    FAIL  ${finding.file}: ${finding.detail}`);

  // ⛔ Each route is probed with a verb it actually implements. A GET to a
  // POST-only handler returns 405 - "wrong verb", not "not allowed" - and
  // requireAdmin() is never reached.
  const targets = adminRouteTargets(files);
  const probes: (Probe & { method: HttpMethod })[] = [];
  for (const target of targets) {
    probes.push({
      path: target.path,
      method: target.method,
      anonymous: await status(target.path, target.method),
      bogusCookie: await status(target.path, target.method, BOGUS),
    });
  }

  const dynamicVerdict = checkAdminResponses(probes);
  console.log('');
  console.log('  DYNAMIC   method / anonymous / well-formed-but-invalid cookie');
  for (const probe of probes) {
    const note = CONDITIONAL_ADMIN_PATHS.includes(probe.path)
      ? '  (conditional - 200 until a passkey exists, then 404 forever; lock 2)'
      : '';
    console.log(
      `    ${probe.method.padEnd(6)} ${String(probe.anonymous).padEnd(4)} ${String(probe.bogusCookie).padEnd(4)} ${probe.path}${note}`,
    );
  }
  console.log('');
  for (const path of dynamicVerdict.refused) console.log(`    PASS  refused  ${path}`);
  for (const path of dynamicVerdict.reachable) console.log(`    PASS  reachable ${path}   (the control)`);
  for (const finding of dynamicVerdict.findings) console.log(`    FAIL  ${finding.path}: ${finding.detail}`);

  /**
   * ⛔ #139. The anonymous GET pages are compared with a missing page's BYTES.
   * Only pages: a POST-only handler is refused at 405 before anything renders.
   */
  const missingPath = `/no-such-page-${Date.now().toString(36)}`;
  const pages = probes.filter(
    (p) => p.method === 'GET' && p.anonymous === 404 && !(p.path in PUBLIC_ADMIN_PATHS),
  );
  const bodyVerdict = checkRefusalBodies({
    missing: await body(missingPath),
    signIn: await body('/admin/sign-in'),
    refusals: await Promise.all(pages.map(async (p) => ({ path: p.path, body: await body(p.path) }))),
  });
  console.log('');
  console.log(`  BODIES    a refused page against ${missingPath}`);
  for (const path of bodyVerdict.refused) console.log(`    PASS  same bytes as a missing page  ${path}`);
  for (const finding of bodyVerdict.findings) console.log(`    FAIL  ${finding.path}: ${finding.detail}`);

  // ⚠️ A conditional path must still not be a server error.
  for (const path of CONDITIONAL_ADMIN_PATHS) {
    const probe = probes.find((p) => p.path === path);
    if (probe && probe.anonymous >= 500) {
      console.error(`FAIL ${path} returned ${probe.anonymous}`);
      process.exit(1);
    }
  }

  if (!staticVerdict.ok || !dynamicVerdict.ok || !bodyVerdict.ok) {
    console.error('\nguard 2 FAILED');
    process.exit(1);
  }
  console.log('\nguard 2 passed: every admin module checks, and every admin route refuses');
}

main().catch((error) => {
  console.error('guard 2 could not run:', error instanceof Error ? error.message : error);
  process.exit(1);
});
