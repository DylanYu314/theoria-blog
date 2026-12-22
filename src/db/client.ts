import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';

/**
 * Pragmas are set once, here, and every one of them is load-bearing:
 *
 * - journal_mode=WAL   Litestream requires it. Without WAL there is no
 *                      replication, and therefore no backup. See ADR-0002.
 * - busy_timeout=5000  A writer holding the lock makes readers wait rather than
 *                      fail immediately. One process, but Next serves requests
 *                      concurrently.
 * - synchronous=NORMAL The right pairing with WAL: durable across process
 *                      crashes, and Litestream is the answer to machine loss.
 * - foreign_keys=ON    ⚠️ Belt and braces, NOT the thing that switches cascades
 *                      on. The SQLite library defaults this OFF per connection,
 *                      and this comment used to say that was the whole story -
 *                      but better-sqlite3 turns it ON itself, before any of our
 *                      code runs. Measured 2026-09-18: a fresh
 *                      `new Database(':memory:')` reports `foreign_keys = 1`
 *                      with no pragma of ours set.
 *
 *                      ⛔ Found by commenting this line out to watch a cascade
 *                      test fail, and watching it pass. It stays, because an
 *                      explicit pragma survives a driver changing its mind, but
 *                      nothing here should claim it is load-bearing when it is
 *                      not.
 */
export function applyPragmas(db: Database.Database): void {
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
}

export function openDatabase(url: string): Database.Database {
  if (url !== ':memory:') {
    const dir = dirname(url);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  }
  const sqlite = new Database(url);
  applyPragmas(sqlite);
  return sqlite;
}

export function createClient(url: string) {
  return drizzle(openDatabase(url), { schema });
}

export type Db = ReturnType<typeof createClient>;

/**
 * The application client is created lazily, on first use.
 *
 * ⛔ This must never run at module load. The Docker image is built by GitHub
 * Actions, which has no database - a top-level connection here would make the
 * build require one, which is exactly what ADR-0001 forbids. The CI step that
 * runs `next build` with DATABASE_URL unset is what keeps this honest.
 */
let cached: Db | undefined;

export function db(): Db {
  if (!cached) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    cached = createClient(url);
  }
  return cached;
}
