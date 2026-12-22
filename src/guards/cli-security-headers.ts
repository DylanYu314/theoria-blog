import {
  ADMIN_PROBE_PATHS,
  MINIMUM_PROBES,
  OUTSIDE_PROXY_MATCHER,
  PUBLIC_PROBE_PATHS,
  checkSecurityHeaders,
  directive,
  expected,
} from './security-headers';
import type { HeaderProbe } from './security-headers';
import { CSP_HEADER, CSP_REPORT_ONLY } from '@/lib/csp';

/**
 * ⭐ #225, against a running container.
 *
 *   BASE_URL=http://127.0.0.1:3000 npx tsx src/guards/cli-security-headers.ts
 *
 * ⛔ A header is a property of a RESPONSE. `next.config.ts` saying the right thing
 * proves nothing about what the container sends — the #199 lesson, where the code was
 * right and the runtime rewrote the request underneath it.
 */

const BASE_URL = (process.env.BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');

async function probe(path: string, kind: 'public' | 'admin'): Promise<HeaderProbe> {
  const response = await fetch(`${BASE_URL}${path}`, { redirect: 'manual' });
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    headers[name.toLowerCase()] = value;
  });
  // ⚠️ Drain the body so the connection is not left half-read.
  await response.arrayBuffer().catch(() => undefined);
  return { path, kind, status: response.status, headers };
}

async function main() {
  console.log('security headers - the policy fourteen files were written for');
  console.log(`  base url     ${BASE_URL}`);
  console.log(`  header       ${CSP_HEADER}`);
  console.log(`  mode         ${CSP_REPORT_ONLY ? 'REPORT-ONLY' : 'ENFORCING'}`);
  console.log(`  probes       ${MINIMUM_PROBES} (at least)`);
  console.log(`  outside the proxy matcher: ${OUTSIDE_PROXY_MATCHER.join(', ')}`);
  console.log('');

  const probes: HeaderProbe[] = [];
  for (const path of PUBLIC_PROBE_PATHS) probes.push(await probe(path, 'public'));
  for (const path of ADMIN_PROBE_PATHS) probes.push(await probe(path, 'admin'));

  console.log('  kind   status  style-src                       path');
  for (const p of probes) {
    const policy = p.headers[CSP_HEADER.toLowerCase()] ?? '';
    const style = policy === '' ? '(no policy)' : (directive(policy, 'style-src') ?? '(none)');
    console.log(
      `  ${p.kind.padEnd(6)} ${String(p.status).padEnd(7)} ${style.padEnd(31)} ${p.path}`,
    );
  }
  console.log('');

  const verdict = checkSecurityHeaders(probes);
  for (const line of verdict.passed) console.log(`    PASS  ${line}`);
  for (const finding of verdict.findings) console.log(`    FAIL  ${finding.path}: ${finding.detail}`);

  if (!verdict.ok) {
    console.error('');
    console.error('expected public:');
    console.error(`  ${expected('public')}`);
    console.error('expected admin:');
    console.error(`  ${expected('admin')}`);
    console.error('\nsecurity headers FAILED');
    process.exit(1);
  }

  console.log(
    `\nsecurity headers passed: ${verdict.passed.length} paths, ` +
      "public style-src 'self' with no escape hatch, admin looser on purpose",
  );
}

main().catch((error) => {
  console.error(
    'the security-header check could not run:',
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});
