/**
 * The refusal that keeps the dev seeder off anything that is not a local file.
 *
 * ⛔ In its own module, with no side effects, so a test can import it WITHOUT
 * running the seeder. `cli-seed-dev.ts` calls main() at module load - importing
 * that to test its guard would seed fifty posts into whatever DATABASE_URL
 * happened to be set.
 */

export class RefusedToSeed extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RefusedToSeed';
  }
}

export interface SeedEnvironment {
  databaseUrl: string | undefined;
  nodeEnv: string | undefined;
}

/**
 * Throws unless this is plainly a local SQLite file.
 *
 * ⚠️ An allowlist of shapes, not a denylist of bad ones. "Reject anything
 * containing ://" is a denylist and the next URL scheme nobody thought of walks
 * straight through it.
 */
export function assertSeedable(env: SeedEnvironment): string {
  const url = (env.databaseUrl ?? '').trim();

  if (!url) throw new RefusedToSeed('DATABASE_URL is not set.');

  if (env.nodeEnv === 'production') {
    throw new RefusedToSeed('refusing to seed with NODE_ENV=production.');
  }

  // ⛔ ':memory:' is allowed - it is a real SQLite target and cannot outlive the
  // process. Everything else must look like a path and nothing else.
  if (url === ':memory:') return url;

  /**
   * ⚠️ ONE rule, deliberately. I first wrote two - a scheme regex AND this - and
   * breaking the regex changed nothing, because the second caught everything
   * the first did. Two overlapping rules mean neither is tested: either can be
   * deleted and the suite stays green. The same trap as overlapping fixtures.
   */
  if (url.includes('://') || url.startsWith('//')) {
    throw new RefusedToSeed(`refusing to seed a non-local database: ${url}`);
  }

  return url;
}
