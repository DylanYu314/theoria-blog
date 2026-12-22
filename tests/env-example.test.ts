import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every variable the application reads must appear in .env.prod.example.
 *
 * ⛔ BLOG_ENROLMENT_TOKEN was missing, and the failure would have been
 * invisible: /api/auth/register returns 404 when it is unset, which is exactly
 * what it returns when registration is legitimately closed. Following the
 * example file would have made first enrolment impossible with no error to
 * explain why.
 */

const EXAMPLE = readFileSync(join(process.cwd(), 'deploy/.env.prod.example'), 'utf8');

/** Set in docker-compose.prod.yml, so deliberately not in the env file. */
const SET_IN_COMPOSE = new Set(['DATABASE_URL', 'BLOG_DOMAIN', 'BLOG_SITE_ADDRESS', 'NODE_OPTIONS']);

/**
 * Baked into the image by image.yml as build args.
 *
 * ⛔ These must NOT appear in .env.prod.example, and not merely because they are
 * redundant there: a value set in .env.prod would OVERRIDE the one the build
 * put in, so /api/health would report a commit the image was not built from -
 * and `commit` disagreeing with the image is precisely what droplet-drift.yml
 * treats as drift. The example file would be instructing me to fake the field
 * the drift check depends on.
 */
const SET_AT_BUILD = new Set(['GIT_SHA', 'BUILT_AT']);

/**
 * ⭐ #288. Set by Next itself, per process: which phase (`phase-production-build`)
 * and which runtime (`nodejs`, `edge`). ⛔ Not in the env file, for the same reason
 * as the build args: a value set there would override Next's, and the job runner
 * reads NEXT_PHASE to stay off during the build. Named, not a prefix — `NEXT_*` as a
 * whole would also exempt any variable of mine that happened to start that way.
 */
const SET_BY_NEXT = new Set(['NEXT_PHASE', 'NEXT_RUNTIME']);

/**
 * Only files that run INSIDE the container are scanned. The drift check
 * runs in GitHub Actions and reads EXPECTED_COMMIT and GITHUB_OUTPUT; those are
 * workflow inputs, not deployment settings, and listing them in .env.prod.example
 * would tell me to set things on the droplet that the droplet never reads.
 *
 * ⚠️ This exclusion is the kind that quietly hollows out a check, so it is
 * narrow and named: CLI entry points only, never a whole directory.
 */
const TOOLING = /\/cli-[a-z-]+\.ts$/;

/**
 * ⚠️ Matches `env.NAME` as well as `process.env.NAME`.
 *
 * ⛔ It used to match only `process.env.NAME`, and that blind spot is exactly
 * the shape of module this repo prefers:
 *
 *     export function cloudflareConfig(env = process.env) {
 *       return { zoneId: env.CLOUDFLARE_ZONE_ID, ... };
 *     }
 *
 * The env parameter is there so the function can be tested without mutating the
 * real environment - and it made every variable that module reads invisible to
 * this guard. I found it by adding two new variables and watching all three
 * tests pass. A scan that finds nothing looks exactly like a clean tree.
 */
/**
 * ⚠️ `[A-Z][A-Z0-9_]*`, and the DIGITS are the point.
 *
 * This was `[A-Z_]+`, which stops at the first digit — so `env.R2_ACCOUNT_ID`
 * was seen as `R2` truncated to `R`, and `env.MEDIA_R2_ACCESS_KEY_ID` as
 * `MEDIA_R`. The guard then demanded that a variable named `R` be documented,
 * which is both wrong and unfixable.
 *
 * ⛔ It went unnoticed because no variable READ IN SOURCE had a digit until
 * #109. The Litestream `R2_*` values are read by litestream.yml as `${R2_…}`,
 * which is a shell expansion this grep never sees. A guard can be wrong for a
 * year about a case that has not come up yet.
 */
const ENV_READ = '(?:process\\.)?env\\.[A-Z][A-Z0-9_]*';

function envVarsUsedInSource(): string[] {
  const files = execFileSync('grep', ['-rlE', ENV_READ, 'src/'], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean)
    .filter((f) => !TOOLING.test(f));

  const names = new Set<string>();
  for (const file of files) {
    const out = execFileSync('grep', ['-hoE', ENV_READ, file], { encoding: 'utf8' });
    for (const line of out.split('\n').filter(Boolean)) {
      names.add(line.replace(/^(?:process\.)?env\./, ''));
    }
  }
  return [...names]
    .filter((n) => !SET_IN_COMPOSE.has(n) && !SET_AT_BUILD.has(n) && !SET_BY_NEXT.has(n) && !n.startsWith('NODE_'))
    .sort();
}

describe('deploy/.env.prod.example', () => {
  const used = envVarsUsedInSource();

  // ⛔ The control. If the grep stops matching - a refactor to a config module,
  // a changed path - `used` becomes [] and `it.each([])` runs zero tests while
  // the file still reports as passing.
  it('found environment variables in the source to check', () => {
    expect(used.length).toBeGreaterThanOrEqual(1);
  });

  // ⛔ The second control, added after the first proved insufficient. A named
  // variable read through an `env` PARAMETER must be found, not just one read
  // off process.env directly - that was the blind spot.
  it('finds a variable read through an env parameter', () => {
    expect(used).toContain('CLOUDFLARE_ZONE_ID');
  });

  it.each(used)('documents %s', (name) => {
    expect(EXAMPLE).toMatch(new RegExp(`^${name}=`, 'm'));
  });

  it('ships no real values', () => {
    // Every key must be empty or a non-secret default. A committed secret is in
    // git history forever.
    for (const line of EXAMPLE.split('\n')) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line);
      if (!m) continue;
      const [, key, value] = m;
      if (key === 'R2_BUCKET') continue; // a bucket name, not a secret
      expect(value, `${key} has a value committed`).toBe('');
    }
  });
});
