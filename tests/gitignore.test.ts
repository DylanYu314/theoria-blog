import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

/**
 * A database or a private key committed once is in git history forever, and the
 * Phase 7 public-tree scanner cannot remove it retroactively. So this asserts
 * the ignore rules against `git check-ignore` itself, not against the text of
 * .gitignore - "the line is present" is not "the path is ignored".
 *
 * The MUST-NOT half is the control. If .gitignore ever grows a rule broad
 * enough to swallow the source tree, every path would come back ignored and the
 * first half would still pass while meaning nothing.
 */
function isIgnored(path: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '-q', '--', path], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// Each path here must be covered by exactly ONE rule, so that deleting that
// rule turns this suite red. An earlier version listed proxy/certs/origin.crt,
// which the `proxy/certs/` directory rule also covers - deleting `*.crt`
// changed nothing and the suite stayed green.
const mustBeIgnored = [
  'data/notes.txt', //           data/      (a name no other rule matches)
  'data/nested/notes.txt', //    data/      (recursive)
  'data/blog.db', //             data/ + *.db
  'blog.db', //                  *.db
  'blog.db-wal', //              *.db-wal
  'blog.db-shm', //              *.db-shm
  '.env', //                     .env
  '.env.prod', //                .env.*
  'deploy/.env.prod', //         .env.* (nested)
  'ops/origin.pem', //           *.pem
  'ops/origin.key', //           *.key
  'ops/origin.crt', //           *.crt      (NOT under proxy/certs/)
  'ops/origin.cert', //          *.cert     (NOT under proxy/certs/)
  'proxy/certs/notes.txt', //    proxy/certs/  (a non-cert name, so only the
  //                             directory rule can be what ignores it)
  '.next/build-manifest.json', // .next/
];

const mustNotBeIgnored = [
  'src/app/page.tsx',
  'src/db/schema.ts',
  '.env.example',
  'deploy/.env.prod.example', // `.env.*` swallows this unless un-ignored
  'ops/generate-emoji.ts',
  'deploy/docker-compose.prod.yml',
  'docs/adr/0001-architecture.md',
  'next.config.ts',
  'package.json',
];

describe('.gitignore', () => {
  it.each(mustBeIgnored)('ignores %s', (path) => {
    expect(isIgnored(path)).toBe(true);
  });

  // The control: these must survive, or the rules above are over-broad and the
  // assertions above prove nothing.
  it.each(mustNotBeIgnored)('does not ignore %s', (path) => {
    expect(isIgnored(path)).toBe(false);
  });

  it('has no secret-shaped file already tracked', () => {
    const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n');
    const offenders = tracked.filter((f) =>
      /\.(db|db-wal|db-shm|pem|key|crt|cert)$/i.test(f) || f.startsWith('data/') || /^\.env(\..*)?$/.test(f),
    );
    expect(offenders).toEqual([]);
  });
});
