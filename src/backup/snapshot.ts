import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import Database from 'better-sqlite3';
import type BetterSqlite3 from 'better-sqlite3';
import { RAW_RETENTION_DAYS } from '@/analytics/rollup';
import { utcDay } from '@/analytics/visitor-hash';
import type { Db } from '@/db/client';
import { settings } from '@/db/schema';
import { backupConfig, deleteSnapshot, getSnapshot, listSnapshots, putSnapshot, snapshotKey, snapshotTime } from './store';
import type { BackupConfig } from './store';

/**
 * ⭐ #381. A copy of the whole database, once a day, kept for 30 days.
 *
 * ⛔ This is the backup. Litestream is not: it copies a delete to R2 within seconds, so a
 * bug that empties the posts empties the replica too. These copies do not change.
 */

export const SNAPSHOT_RETENTION_DAYS = 30;
const DAY = 86_400;

/**
 * ⛔ Emptied before the copy leaves the container. /privacy promises that the key which
 * could tie a view or a like to an address is deleted on time, and a copy kept for 30
 * days would keep the key for 30 days. The others are sign-ins, which are no use in a
 * restored database and are not something to leave lying about.
 */
export const NEVER_IN_A_SNAPSHOT = ['visitor_salts', 'like_salts', 'sessions', 'webauthn_challenges', 'auth_attempts'] as const;

/**
 * Writes the copy to `path`. ⛔ The second VACUUM is the point: a deleted row's bytes stay
 * in the file until it is rewritten, so an empty table alone proves nothing.
 */
export function writeSnapshot(source: BetterSqlite3.Database, path: string, now: number): void {
  source.prepare('VACUUM INTO ?').run(path);
  const copy = new Database(path);
  try {
    for (const table of NEVER_IN_A_SNAPSHOT) copy.exec(`DELETE FROM ${table}`);
    // ⛔ "The individual records are deleted after 90 days" has to hold in here as well, so a
    // record goes in only if it will still be under 90 days old when this copy is deleted.
    copy.prepare('DELETE FROM view_unique WHERE day < ?').run(utcDay(now - (RAW_RETENTION_DAYS - SNAPSHOT_RETENTION_DAYS) * DAY));
    copy.exec('VACUUM');
    const verdict = copy.pragma('integrity_check', { simple: true });
    if (verdict !== 'ok') throw new Error(`the snapshot is damaged: ${String(verdict)}`);
  } finally {
    copy.close();
  }
}

export const LAST_SNAPSHOT = 'last_snapshot';

/** Seconds since the last snapshot that reached R2, or null if none ever has. */
export function snapshotAge(sqlite: BetterSqlite3.Database, now: number): number | null {
  const row = sqlite.prepare('SELECT value FROM settings WHERE key = ?').get(LAST_SNAPSHOT) as { value: string } | undefined;
  const at = row ? snapshotTime(row.value) : null;
  return at === null ? null : Math.max(0, now - at);
}

/** The snapshots, oldest first, that are past their 30 days. ⚠️ Never the newest, however old it is. */
export function expired(keys: readonly string[], now: number): string[] {
  return keys.slice(0, -1).filter((key) => snapshotTime(key)! <= now - SNAPSHOT_RETENTION_DAYS * DAY);
}

export async function takeSnapshot(db: Db, now: number, config: BackupConfig | null = backupConfig()): Promise<string | null> {
  // A fresh clone has no bucket. ⚠️ Not silent: health's snapshotAgeSeconds stays null.
  if (!config) return null;

  const dir = mkdtempSync(join(tmpdir(), 'snapshot-'));
  try {
    const path = join(dir, 'blog.db');
    writeSnapshot(db.$client, path, now);
    const body = await promisify(gzip)(readFileSync(path));
    const key = snapshotKey(now);
    await putSnapshot(config, key, body);

    // ⭐ Read back, because "R2 said 200" is not "the copy is there and whole".
    const stored = await getSnapshot(config, key);
    if (!stored.equals(body)) throw new Error(`${key} came back different: sent ${body.byteLength} bytes, read ${stored.byteLength}`);

    db.insert(settings)
      .values({ key: LAST_SNAPSHOT, value: key, updatedAt: now })
      .onConflictDoUpdate({ target: settings.key, set: { value: key, updatedAt: now } })
      .run();

    // Only after a good copy is in, so a month of failures cannot delete the last good one.
    for (const old of expired((await listSnapshots(config)).map((object) => object.key), now)) await deleteSnapshot(config, old);
    return key;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function unpackSnapshot(body: Buffer): Promise<Buffer> {
  return promisify(gunzip)(body);
}
