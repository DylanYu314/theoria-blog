import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type Database from 'better-sqlite3';

/**
 * Applies the SQL files in drizzle/ in order, once each.
 *
 * Deliberately not drizzle-orm's `migrate()` helper: the container entrypoint
 * has to run migrations and exit non-zero BEFORE the server listens, so the old
 * container keeps serving a failed deploy. A
 * plain, readable function is easier to be sure about than a helper whose
 * failure mode I would have to go and read.
 *
 * Each file is applied inside a transaction, so a file that fails half way
 * leaves nothing behind.
 */
export const MIGRATIONS_DIR = join(process.cwd(), 'drizzle');

export function migrationFiles(dir: string = MIGRATIONS_DIR): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
}

export function applyMigrations(db: Database.Database, dir: string = MIGRATIONS_DIR): string[] {
  db.exec(`CREATE TABLE IF NOT EXISTS _migrations (
    name TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL DEFAULT (unixepoch())
  )`);

  const done = new Set(
    db.prepare('SELECT name FROM _migrations').all().map((r) => (r as { name: string }).name),
  );
  const insert = db.prepare('INSERT INTO _migrations (name) VALUES (?)');
  const applied: string[] = [];

  for (const name of migrationFiles(dir)) {
    if (done.has(name)) continue;
    const sql = readFileSync(join(dir, name), 'utf8');
    const statements = sql
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);

    db.transaction(() => {
      for (const statement of statements) db.exec(statement);
      insert.run(name);
    })();

    applied.push(name);
  }

  return applied;
}

export function appliedMigrations(db: Database.Database): string[] {
  const exists = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='_migrations'")
    .get();
  if (!exists) return [];
  return db
    .prepare('SELECT name FROM _migrations ORDER BY name')
    .all()
    .map((r) => (r as { name: string }).name);
}
