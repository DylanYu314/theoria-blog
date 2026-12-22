import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  deriveState,
  parseMetric,
  readLitestreamHealth,
  stateFilePath,
} from '../src/lib/litestream';

/** A real capture from litestream 0.5.17, trimmed. */
const METRICS = `# HELP litestream_db_size The current size of the real DB
# TYPE litestream_db_size gauge
litestream_db_size{db="/data/blog.db"} 16384
# HELP litestream_disk_full Whether replication is paused because the local disk is full
# TYPE litestream_disk_full gauge
litestream_disk_full{db="/data/blog.db"} 0
# HELP litestream_sync_count Number of sync operations performed
# TYPE litestream_sync_count counter
litestream_sync_count{db="/data/blog.db"} 42
# HELP litestream_sync_error_count Number of sync errors that have occurred
# TYPE litestream_sync_error_count counter
litestream_sync_error_count{db="/data/blog.db"} 0
# HELP litestream_sync_seconds Time spent syncing shadow WAL, in seconds
# TYPE litestream_sync_seconds counter
litestream_sync_seconds{db="/data/blog.db"} 0.002741298
`;

let dir: string;
let dbUrl: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-ls-'));
  dbUrl = join(dir, 'blog.db');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('parseMetric', () => {
  it('reads a counter', () => {
    expect(parseMetric(METRICS, 'litestream_sync_count')).toBe(42);
  });

  it('does not confuse a metric with one that shares its prefix', () => {
    // ⛔ litestream_sync_count is a prefix of nothing here, but
    // litestream_sync_error_count starts with litestream_sync_ - a naive
    // startsWith would return the wrong number, silently.
    expect(parseMetric(METRICS, 'litestream_sync_error_count')).toBe(0);
    expect(parseMetric(METRICS, 'litestream_sync_count')).not.toBe(0);
  });

  it('ignores comment lines', () => {
    expect(parseMetric(METRICS, 'litestream_db_size')).toBe(16384);
  });

  // The control: an absent metric must be null, not 0. Zero is a real reading.
  it('returns null for a metric that is absent', () => {
    expect(parseMetric(METRICS, 'litestream_nonexistent')).toBeNull();
  });
});

describe('deriveState - freshness without a "last sync" metric', () => {
  /**
   * ⚠️ litestream exposes NO seconds-since-last-sync metric.
   * `litestream_sync_seconds` sounds like one and is a counter of time SPENT
   * syncing - about 0.003 forever. Reporting that as freshness would look
   * healthy on a replication that died months ago.
   */
  it('treats a first observation as fresh', () => {
    expect(deriveState(null, 10, 1000)).toEqual({ syncCount: 10, changedAt: 1000 });
  });

  it('advances changedAt when the counter moves', () => {
    expect(deriveState({ syncCount: 10, changedAt: 1000 }, 11, 1050)).toEqual({
      syncCount: 11,
      changedAt: 1050,
    });
  });

  // ⛔ The one that matters: a stalled counter must NOT refresh the timestamp,
  // or staleness can never grow and the drift check never fires.
  it('keeps changedAt when the counter is stalled', () => {
    expect(deriveState({ syncCount: 10, changedAt: 1000 }, 10, 99999)).toEqual({
      syncCount: 10,
      changedAt: 1000,
    });
  });

  it('treats a counter reset as fresh activity', () => {
    // litestream restarting zeroes its counters; that is activity, not a stall.
    expect(deriveState({ syncCount: 500, changedAt: 1000 }, 3, 2000)).toEqual({
      syncCount: 3,
      changedAt: 2000,
    });
  });
});

describe('readLitestreamHealth', () => {
  const ok = async () => new Response(METRICS, { status: 200 });

  it('reports running with a real staleness figure', async () => {
    const first = await readLitestreamHealth(dbUrl, 1000, ok as unknown as typeof fetch);
    expect(first.running).toBe(true);
    expect(first.lastSyncSeconds).toBe(0);
    expect(first.syncErrors).toBe(0);
    expect(first.diskFull).toBe(false);
  });

  it('grows staleness while the counter is stalled', async () => {
    await readLitestreamHealth(dbUrl, 1000, ok as unknown as typeof fetch);
    const later = await readLitestreamHealth(dbUrl, 1950, ok as unknown as typeof fetch);
    // 950 seconds stale - past the 900 the drift check fires on.
    expect(later.lastSyncSeconds).toBe(950);
  });

  it('resets staleness when the counter advances', async () => {
    await readLitestreamHealth(dbUrl, 1000, ok as unknown as typeof fetch);
    const moved = METRICS.replace('} 42', '} 43');
    const after = await readLitestreamHealth(
      dbUrl,
      1950,
      (async () => new Response(moved, { status: 200 })) as unknown as typeof fetch,
    );
    expect(after.lastSyncSeconds).toBe(0);
  });

  // ⛔ The control. Null, never 0 - 0 would read as "synced a second ago" and a
  // replication that never started would never trip the drift check.
  it('reports null, not 0, when the daemon is unreachable', async () => {
    const failing = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    const health = await readLitestreamHealth(dbUrl, 1000, failing);
    expect(health.lastSyncSeconds).toBeNull();
    expect(health.running).toBe(false);
  });

  it('reports null when metrics answer but carry no litestream metrics', async () => {
    const empty = (async () => new Response('# nothing here\n', { status: 200 })) as unknown as typeof fetch;
    const health = await readLitestreamHealth(dbUrl, 1000, empty);
    expect(health.running).toBe(false);
    expect(health.lastSyncSeconds).toBeNull();
  });

  it('survives a corrupt state file rather than 500ing', async () => {
    writeFileSync(stateFilePath(dbUrl), 'not json at all');
    const health = await readLitestreamHealth(dbUrl, 1000, ok as unknown as typeof fetch);
    expect(health.running).toBe(true);
    expect(health.lastSyncSeconds).toBe(0);
  });

  it('persists its observation next to the database', async () => {
    await readLitestreamHealth(dbUrl, 1234, ok as unknown as typeof fetch);
    const written: unknown = JSON.parse(readFileSync(stateFilePath(dbUrl), 'utf8'));
    expect(written).toEqual({ syncCount: 42, changedAt: 1234 });
  });
});

/**
 * ⛔ #381. /privacy says a deleted key is gone from the backups "about two days later". By
 * Litestream's documentation that delay is interval + retention, so the two move together.
 */
it('Litestream keeps no more history than the privacy page says', () => {
  const config = parse(readFileSync('deploy/litestream.yml', 'utf8')) as { snapshot?: { interval?: string; retention?: string } };
  expect(config.snapshot).toEqual({ interval: '24h', retention: '24h' });
  expect(readFileSync('src/app/(public)/privacy/page.tsx', 'utf8').match(/about two days later/g)).toHaveLength(2);
});
