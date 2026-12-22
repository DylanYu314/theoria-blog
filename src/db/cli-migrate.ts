/**
 * Applies pending migrations to DATABASE_URL and exits.
 *
 * ⛔ Exits non-zero on failure. The container entrypoint runs this BEFORE the
 * server listens, so a failed migration leaves the previous container serving
 * rather than promoting a broken one.
 */
import { openDatabase } from './client';
import { applyMigrations } from './migrate';

const url = process.env.DATABASE_URL ?? 'data/blog.dev.db';
const db = openDatabase(url);

try {
  const applied = applyMigrations(db);
  if (applied.length === 0) console.log(`no pending migrations (${url})`);
  else console.log(`applied ${applied.length} migration(s) to ${url}:\n  ${applied.join('\n  ')}`);
} catch (error) {
  console.error(`migration failed against ${url}`);
  console.error(error);
  process.exit(1);
} finally {
  db.close();
}
