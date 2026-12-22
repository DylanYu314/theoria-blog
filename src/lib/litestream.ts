import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Answering "is replication still running" from the app.
 *
 * ⚠️ Litestream exposes NO "seconds since last sync" metric. `litestream_sync_seconds`
 * sounds like one and is not - it is a counter of time SPENT syncing, so it reads
 * about 0.003 forever. Reporting it as freshness would look healthy on a
 * replication that died months ago, and the drift check would never fire.
 *
 * So freshness is derived: `litestream_sync_count` increments once per sync
 * interval while the daemon is alive. We persist the last count we saw and when
 * it last CHANGED; seconds since that change is the real staleness.
 */

export const METRICS_URL = 'http://127.0.0.1:9090/metrics';

export interface LitestreamState {
  syncCount: number;
  changedAt: number;
}

export interface LitestreamHealth {
  /** Seconds since the sync counter last advanced. Null if unreachable. */
  lastSyncSeconds: number | null;
  /** True only if the metrics endpoint answered. */
  running: boolean;
  syncErrors: number | null;
  diskFull: boolean | null;
}

/** Parses one Prometheus gauge/counter, summed across label sets. */
export function parseMetric(text: string, name: string): number | null {
  let total: number | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('#')) continue;
    if (!line.startsWith(name)) continue;
    const rest = line.slice(name.length);
    // Must be followed by `{` or whitespace, so litestream_sync_count does not
    // also match litestream_sync_count_total or litestream_sync_error_count.
    if (rest.length > 0 && rest[0] !== '{' && rest[0] !== ' ') continue;
    const value = Number(line.trim().split(/\s+/).pop());
    if (Number.isFinite(value)) total = (total ?? 0) + value;
  }
  return total;
}

export function stateFilePath(databaseUrl: string): string {
  return join(dirname(databaseUrl), '.litestream-observed.json');
}

function readState(path: string): LitestreamState | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (
      typeof parsed === 'object' && parsed !== null &&
      typeof (parsed as LitestreamState).syncCount === 'number' &&
      typeof (parsed as LitestreamState).changedAt === 'number'
    ) {
      return parsed as LitestreamState;
    }
  } catch {
    // Missing or corrupt: treated as "never observed", not as an error. The
    // container's first health check legitimately has no prior observation.
  }
  return null;
}

function writeState(path: string, state: LitestreamState): void {
  try {
    writeFileSync(path, JSON.stringify(state));
  } catch {
    // A read-only or full disk must not turn a health check into a 500. The
    // dbWritable field is what reports that condition.
  }
}

/**
 * Pure core, so the derivation is testable without a running daemon or a clock.
 */
export function deriveState(
  previous: LitestreamState | null,
  syncCount: number,
  now: number,
): LitestreamState {
  if (previous === null) return { syncCount, changedAt: now };
  if (syncCount > previous.syncCount) return { syncCount, changedAt: now };
  // Counter reset (litestream restarted) also counts as fresh activity.
  if (syncCount < previous.syncCount) return { syncCount, changedAt: now };
  return previous;
}

export async function readLitestreamHealth(
  databaseUrl: string,
  now: number = Math.floor(Date.now() / 1000),
  fetchImpl: typeof fetch = fetch,
): Promise<LitestreamHealth> {
  let text: string;
  try {
    const response = await fetchImpl(METRICS_URL, { signal: AbortSignal.timeout(500) });
    if (!response.ok) throw new Error(`metrics returned ${response.status}`);
    text = await response.text();
  } catch {
    // ⛔ Null, never 0. Zero reads as "synced a second ago", and the drift check
    // fires above 900 - so a replication that never started would never alert.
    return { lastSyncSeconds: null, running: false, syncErrors: null, diskFull: null };
  }

  const syncCount = parseMetric(text, 'litestream_sync_count');
  if (syncCount === null) {
    return { lastSyncSeconds: null, running: false, syncErrors: null, diskFull: null };
  }

  const path = stateFilePath(databaseUrl);
  const next = deriveState(readState(path), syncCount, now);
  writeState(path, next);

  return {
    lastSyncSeconds: now - next.changedAt,
    running: true,
    syncErrors: parseMetric(text, 'litestream_sync_error_count'),
    diskFull: (parseMetric(text, 'litestream_disk_full') ?? 0) > 0,
  };
}
