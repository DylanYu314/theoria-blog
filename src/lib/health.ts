import { drizzle } from 'drizzle-orm/better-sqlite3';
import { ON_DEMAND_KINDS } from '@/jobs/kinds';
import { jobHealth } from '@/jobs/runner';
import type { JobHealth } from '@/jobs/runner';
import type BetterSqlite3 from 'better-sqlite3';
import { snapshotAge } from '@/backup/snapshot';
import { appliedMigrations, migrationFiles } from '@/db/migrate';

/**
 * Only the variables health actually reads. Deliberately not NodeJS.ProcessEnv:
 * that type requires NODE_ENV under Next's build-time types, so a test passing
 * a single-key object fails `next build` while `tsc --noEmit` accepts it.
 */
export type HealthEnv = Record<string, string | undefined>;

export interface Health {
  status: 'ok' | 'degraded';
  /** The commit this image was built from. */
  commit: string;
  builtAt: string | null;
  /** When this process started - NOT when it was built. Guard 1 reads this. */
  startedAt: string;
  dbWritable: boolean;
  migrations: { applied: number; pending: number };
  litestreamLastSyncSeconds: number | null;
  /** False when replication is not configured or the daemon is not answering. */
  litestreamRunning: boolean;
  litestreamSyncErrors: number | null;
  /** ⭐ #381. Since the last daily copy reached R2; null when none ever has. */
  snapshotAgeSeconds: number | null;
  posts: number;
  /**
   * ⭐ #288. The job runner. ⚠️ Reported, never part of `status`: a failed cleanup is
   * something to see, not a reason for auto-deploy to roll a good image back.
   */
  jobs: JobHealth;
}

/**
 * ⛔ "unknown" means the image was built by something other than the documented
 * workflow, and the drift check must treat that as drift - exactly as MiO's
 * does. It is not a harmless default.
 */
export function commitSha(env: HealthEnv = process.env): string {
  const sha = env.GIT_SHA?.trim();
  return sha && sha.length > 0 ? sha : 'unknown';
}

/**
 * Derived from `performance.timeOrigin`, which is fixed for the life of the
 * process and evaluated per request. A module-level `Date.now()` would be baked
 * into the build output if this route were ever prerendered, and guard 1 would
 * then compare two identical constants and conclude nothing had restarted.
 */
export function startedAt(): string {
  return new Date(performance.timeOrigin).toISOString();
}

/**
 * Proves the database can actually be written to, rather than that a file
 * exists.
 *
 * ⚠️ `BEGIN IMMEDIATE` alone is NOT enough: SQLite defers acquiring the write
 * lock until a statement actually writes, so it succeeds on a read-only
 * connection and this function would have reported a read-only database as
 * healthy - the exact case the field exists to catch. So it performs a real
 * DDL write and rolls it back, leaving nothing behind and causing no
 * replication churn.
 */
export function isDbWritable(sqlite: BetterSqlite3.Database): boolean {
  try {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      sqlite.exec('CREATE TABLE __health_probe (x)');
      return true;
    } finally {
      sqlite.exec('ROLLBACK');
    }
  } catch {
    // A failed BEGIN leaves no transaction; a failed write is rolled back
    // above. Either way there is nothing to clean up here.
    return false;
  }
}

export function migrationState(sqlite: BetterSqlite3.Database): { applied: number; pending: number } {
  const applied = appliedMigrations(sqlite);
  const all = migrationFiles();
  return { applied: applied.length, pending: Math.max(0, all.length - applied.length) };
}

export function publishedPostCount(sqlite: BetterSqlite3.Database): number {
  try {
    const row = sqlite
      .prepare("SELECT count(*) AS c FROM posts WHERE status = 'published'")
      .get() as { c: number } | undefined;
    return row?.c ?? 0;
  } catch {
    return 0;
  }
}

export interface LitestreamFacts {
  lastSyncSeconds: number | null;
  running: boolean;
  syncErrors: number | null;
}

const NO_LITESTREAM: LitestreamFacts = {
  lastSyncSeconds: null,
  running: false,
  syncErrors: null,
};

function snapshotAgeOf(sqlite: BetterSqlite3.Database): number | null {
  try {
    return snapshotAge(sqlite, Math.floor(Date.now() / 1000));
  } catch {
    // Before the migrations there is no settings table, and so no snapshot.
    return null;
  }
}

function jobHealthOf(sqlite: BetterSqlite3.Database): JobHealth {
  try {
    return jobHealth(drizzle(sqlite), Math.floor(Date.now() / 1000), ON_DEMAND_KINDS);
  } catch (error) {
    // ⚠️ A database with no jobs table yet (before migrations) still gets a health answer.
    return { failed: 0, overdueSeconds: null, lastError: error instanceof Error ? error.message : String(error) };
  }
}

export function buildHealth(
  sqlite: BetterSqlite3.Database,
  env: HealthEnv = process.env,
  litestream: LitestreamFacts = NO_LITESTREAM,
): Health {
  const dbWritable = isDbWritable(sqlite);
  const migrations = migrationState(sqlite);
  return {
    // Degraded rather than ok if the database is read-only or a migration never
    // ran: the process is up, but it cannot do its job.
    status: dbWritable && migrations.pending === 0 ? 'ok' : 'degraded',
    commit: commitSha(env),
    builtAt: env.BUILT_AT?.trim() || null,
    startedAt: startedAt(),
    dbWritable,
    migrations,
    // ⛔ Null, never 0, when replication is not running. Zero reads as "synced a
    // second ago" and the drift check - which fires above 900 - would never
    // trigger on a replication that never started.
    litestreamLastSyncSeconds: litestream.lastSyncSeconds,
    litestreamRunning: litestream.running,
    litestreamSyncErrors: litestream.syncErrors,
    snapshotAgeSeconds: snapshotAgeOf(sqlite),
    posts: publishedPostCount(sqlite),
    jobs: jobHealthOf(sqlite),
  };
}
