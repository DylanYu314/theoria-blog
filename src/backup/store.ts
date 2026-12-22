import { AwsClient } from 'aws4fetch';
import { putBytes } from '@/lib/s3-put';
import { listingIsUnusable, parseListing } from '@/media/media-sweep';
import type { BucketObject } from '@/media/media-sweep';

/**
 * ⭐ #381. The backup bucket, for the daily snapshots.
 *
 * ⛔ Litestream's credential, and the bucket the live replica is in. Everything here is
 * held to one prefix: `requireSnapshotKey` refuses any other key before a request is
 * made, so no bug in a caller can write over the replica or delete a piece of it.
 */

export interface BackupConfig {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** ⚠️ Tests only: points the real requests at a local server. */
  endpointOverride?: string;
}

const NAMES = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'] as const;

/** Null when R2 is not set up, which is a fresh clone — the same rule docker-entrypoint.sh uses. */
export function backupConfig(env: Record<string, string | undefined> = process.env): BackupConfig | null {
  const [accountId, accessKeyId, secretAccessKey, bucket] = NAMES.map((name) => (env[name] ?? '').trim());
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  return { accountId, accessKeyId, secretAccessKey, bucket };
}

export const SNAPSHOT_PREFIX = 'snapshots/';

/**
 * `snapshots/2026-12-22T180000Z.db.gz`. ⚠️ To the second, not the day: with a bucket lock
 * on the prefix an object cannot be written twice, so a second run on one day needs its
 * own name.
 */
export function snapshotKey(now: number): string {
  const iso = new Date(now * 1000).toISOString();
  return `${SNAPSHOT_PREFIX}${iso.slice(0, 10)}T${iso.slice(11, 19).replaceAll(':', '')}Z.db.gz`;
}

const KEY = /^snapshots\/(\d{4}-\d{2}-\d{2})T(\d{2})(\d{2})(\d{2})Z\.db\.gz$/;

/** When a snapshot was taken, from its name; null for anything that is not one. */
export function snapshotTime(key: string): number | null {
  const match = KEY.exec(key);
  if (!match) return null;
  const time = Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}Z`);
  return Number.isNaN(time) ? null : time / 1000;
}

function requireSnapshotKey(key: string): void {
  if (snapshotTime(key) === null) throw new Error(`refusing to touch ${JSON.stringify(key)}: it is not a snapshot`);
}

const TIMEOUT_MS = 60_000;

const client = (config: BackupConfig) =>
  new AwsClient({ accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, region: 'auto', service: 's3', retries: 2 });

const url = (config: BackupConfig, path: string) =>
  `${config.endpointOverride ?? `https://${config.accountId}.r2.cloudflarestorage.com`}/${config.bucket}${path}`;

/** ⚠️ A time limit on every request: jobs run one at a time, so one that hangs stops scheduled posts too. */
const send = (config: BackupConfig, path: string, init: RequestInit = {}): Promise<Response> =>
  client(config).fetch(url(config, path), { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });

/** ⛔ Says which step and what R2 answered. The body names the reason; the status alone does not. */
async function refuse(what: string, response: Response): Promise<never> {
  const body = await response.text().catch(() => '');
  throw new Error(`${what}: ${response.status} ${body.slice(0, 200)}`.trim());
}

export async function putSnapshot(config: BackupConfig, key: string, body: Buffer): Promise<void> {
  requireSnapshotKey(key);
  const response = await putBytes(client(config), url(config, `/${key}`), body, { 'content-type': 'application/gzip' }, AbortSignal.timeout(TIMEOUT_MS));
  if (!response.ok) await refuse(`could not write ${key}`, response);
  await response.arrayBuffer();
}

export async function getSnapshot(config: BackupConfig, key: string): Promise<Buffer> {
  requireSnapshotKey(key);
  const response = await send(config, `/${key}`);
  if (!response.ok) await refuse(`could not read ${key}`, response);
  return Buffer.from(await response.arrayBuffer());
}

export async function deleteSnapshot(config: BackupConfig, key: string): Promise<void> {
  requireSnapshotKey(key);
  const response = await send(config, `/${key}`, { method: 'DELETE' });
  if (!response.ok) await refuse(`could not delete ${key}`, response);
  await response.arrayBuffer();
}

/** Oldest first. ⛔ Anything under the prefix that is not named like a snapshot is left out. */
export async function listSnapshots(config: BackupConfig): Promise<BucketObject[]> {
  const found: BucketObject[] = [];
  let token: string | null = null;
  do {
    const query = new URLSearchParams({ 'list-type': '2', prefix: SNAPSHOT_PREFIX });
    if (token) query.set('continuation-token', token);
    const response = await send(config, `?${query.toString()}`);
    if (!response.ok) await refuse('could not list the snapshots', response);
    const listing = parseListing(await response.text());
    if (listingIsUnusable(listing)) throw new Error('could not list the snapshots: the listing was cut short');
    found.push(...listing.objects.filter((object) => snapshotTime(object.key) !== null));
    token = listing.nextToken;
  } while (token !== null);
  return found.sort((a, b) => a.key.localeCompare(b.key));
}
