import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type BetterSqlite3 from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expired, snapshotAge, takeSnapshot, unpackSnapshot, writeSnapshot } from '../src/backup/snapshot';
import { backupConfig, deleteSnapshot, listSnapshots, putSnapshot, snapshotKey, snapshotTime } from '../src/backup/store';
import type { BackupConfig } from '../src/backup/store';
import { createClient } from '../src/db/client';
import type { Db } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { RECURRING } from '../src/jobs/catalogue';

/** ⭐ #381. The daily snapshot, against a local server that behaves like the bucket. */

const NOW = Date.parse('2026-12-22T18:00:00Z') / 1000;
const DAY = 86_400;
const SALT = 'feedfacecafebeef'.repeat(4);
const LIKE_SALT = 'deadbeef0badf00d'.repeat(4);
const TOKEN = 'token-hash-that-must-not-travel';

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
let server: Server;
let objects: Map<string, Buffer>;
let requests: { method: string; path: string; length: string | undefined }[];
let config: BackupConfig;
let mangle: ((method: string, key: string) => { status: number; body: string } | null) | null;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-snapshot-'));
  db = createClient(join(dir, 'test.db'));
  sqlite = db.$client;
  applyMigrations(sqlite);
  sqlite.exec(`
    INSERT INTO posts (id, slug, status) VALUES ('p1', 'kept', 'published');
    INSERT INTO visitor_salts (day, salt) VALUES ('2026-12-22', '${SALT}');
    INSERT INTO like_salts (epoch, salt) VALUES (1, '${LIKE_SALT}');
    INSERT INTO sessions (id, token_hash, expires_at) VALUES ('s1', '${TOKEN}', 9999999999);
    INSERT INTO webauthn_challenges (id, challenge, kind, expires_at) VALUES ('c1', 'a-challenge', 'authentication', 1);
    INSERT INTO auth_attempts (id, ip_hash, kind, succeeded) VALUES ('a1', 'an-ip-hash', 'webauthn', 0);
    INSERT INTO recovery_codes (id, code_hash) VALUES ('r1', 'argon');
    INSERT INTO view_unique (day, post_id, visitor_hash) VALUES
      ('2026-10-22', 'p1', 'sixty-one-days'), ('2026-10-23', 'p1', 'sixty-days'), ('2026-12-22', 'p1', 'today');
  `);

  objects = new Map();
  requests = [];
  mangle = null;
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const url = new URL(request.url!, 'http://x');
      const key = url.pathname.replace('/backups/', '');
      requests.push({ method: request.method!, path: request.url!, length: request.headers['content-length'] });
      const instead = mangle?.(request.method!, key);
      if (instead) return void response.writeHead(instead.status).end(instead.body);
      if (url.searchParams.has('list-type')) {
        const prefix = url.searchParams.get('prefix') ?? '';
        const rows = [...objects].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => `<Contents><Key>${k}</Key><Size>${v.byteLength}</Size></Contents>`);
        return void response.end(`<ListBucketResult><IsTruncated>false</IsTruncated>${rows.join('')}</ListBucketResult>`);
      }
      if (request.method === 'PUT') objects.set(key, Buffer.concat(chunks));
      if (request.method === 'DELETE') objects.delete(key);
      if (request.method === 'GET' && !objects.has(key)) return void response.writeHead(404).end('<Code>NoSuchKey</Code>');
      response.end(request.method === 'GET' ? objects.get(key) : undefined);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  config = { accountId: 'a', accessKeyId: 'k', secretAccessKey: 's', bucket: 'backups', endpointOverride: `http://127.0.0.1:${port}` };
});

afterEach(async () => {
  sqlite.close();
  await new Promise((resolve) => server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
});

/** The database out of what the bucket was sent, never out of what was meant to be sent. */
async function restored(key: string): Promise<{ bytes: Buffer; database: BetterSqlite3.Database }> {
  const bytes = await unpackSnapshot(objects.get(key)!);
  const path = join(dir, 'restored.db');
  writeFileSync(path, bytes);
  return { bytes, database: new Database(path, { readonly: true }) };
}
const count = (database: BetterSqlite3.Database, table: string) => (database.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

describe('what is in a snapshot', () => {
  it('the posts are, and so is the way back in', async () => {
    const { database } = await restored((await takeSnapshot(db, NOW, config))!);
    expect(database.prepare('SELECT slug FROM posts').all()).toEqual([{ slug: 'kept' }]);
    expect(count(database, 'recovery_codes')).toBe(1);
    database.close();
  });

  it.each(['visitor_salts', 'like_salts', 'sessions', 'webauthn_challenges', 'auth_attempts'])('⛔ %s is empty in the copy, and untouched in the live database', async (table) => {
    const { database } = await restored((await takeSnapshot(db, NOW, config))!);
    expect(count(database, table)).toBe(0);
    database.close();
    expect(count(sqlite, table)).toBe(1);
  });

  /** ⛔ An empty table proves nothing about the file: a deleted row's bytes stay until it is rewritten. */
  it('⛔ the keys are not in the BYTES either — and they are in the live file, so this can find them', async () => {
    const { bytes, database } = await restored((await takeSnapshot(db, NOW, config))!);
    database.close();
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
    const live = readFileSync(join(dir, 'test.db'));
    for (const secret of [SALT, LIKE_SALT, TOKEN]) {
      expect(live.includes(secret)).toBe(true);
      expect(bytes.includes(secret)).toBe(false);
    }
  });

  /** /privacy: "deleted after 90 days". 60 days old going in is 90 when the copy goes. */
  it('⛔ a view record goes in only if it is under 90 days old for as long as the copy lives', async () => {
    const { database } = await restored((await takeSnapshot(db, NOW, config))!);
    expect(database.prepare('SELECT visitor_hash AS v FROM view_unique ORDER BY day').all()).toEqual([{ v: 'sixty-days' }, { v: 'today' }]);
    database.close();
  });

  it('includes what is still in the write-ahead log', () => {
    sqlite.exec("INSERT INTO posts (id, slug, status) VALUES ('p2', 'a-moment-ago', 'draft')");
    writeSnapshot(sqlite, join(dir, 'copy.db'), NOW);
    const copy = new Database(join(dir, 'copy.db'));
    expect(count(copy, 'posts')).toBe(2);
    copy.close();
  });
});

describe('sending it', () => {
  it('says its length (#199), and leaves nothing behind on the disk', async () => {
    const before = readdirSync(tmpdir()).filter((name) => name.startsWith('snapshot-'));
    const key = await takeSnapshot(db, NOW, config);
    expect(key).toBe('snapshots/2026-12-22T180000Z.db.gz');
    expect(requests[0]).toMatchObject({ method: 'PUT', length: String(objects.get(key!)!.byteLength) });
    expect(readdirSync(tmpdir()).filter((name) => name.startsWith('snapshot-'))).toEqual(before);
  });

  it('health counts from the last one that arrived, and is null before the first', async () => {
    expect(snapshotAge(sqlite, NOW)).toBeNull();
    await takeSnapshot(db, NOW, config);
    expect(snapshotAge(sqlite, NOW + 90)).toBe(90);
  });

  it('⛔ a refusal is thrown with R2\'s reason, and is not recorded as a snapshot', async () => {
    mangle = (method) => (method === 'PUT' ? { status: 403, body: '<Code>AccessDenied</Code>' } : null);
    await expect(takeSnapshot(db, NOW, config)).rejects.toThrow(/could not write snapshots\/.*403.*AccessDenied/);
    expect(snapshotAge(sqlite, NOW)).toBeNull();
  });

  it('⛔ a copy that reads back different is not a backup', async () => {
    mangle = (method, key) => (method === 'GET' && key.startsWith('snapshots/') ? { status: 200, body: 'half of it' } : null);
    await expect(takeSnapshot(db, NOW, config)).rejects.toThrow(/came back different/);
    expect(snapshotAge(sqlite, NOW)).toBeNull();
  });

  it('⛔ a server that is not there is an error, not a success', async () => {
    await expect(takeSnapshot(db, NOW, { ...config, endpointOverride: 'http://127.0.0.1:1' })).rejects.toThrow();
    expect(snapshotAge(sqlite, NOW)).toBeNull();
  });

  it('with no bucket set up it sends nothing, and health goes on saying null', async () => {
    expect(backupConfig({ R2_ACCOUNT_ID: 'a', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: ' ', R2_BUCKET: 'b' })).toBeNull();
    expect(backupConfig({ R2_ACCOUNT_ID: 'a', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's', R2_BUCKET: 'b' })).toMatchObject({ bucket: 'b' });
    expect(await takeSnapshot(db, NOW, null)).toBeNull();
    expect(requests).toEqual([]);
  });
});

describe('the thirty days', () => {
  const at = (days: number) => snapshotKey(NOW - days * DAY);

  it('deletes what is thirty days old and keeps what is not', async () => {
    for (const days of [31, 30, 29, 1]) objects.set(at(days), Buffer.from('x'));
    await takeSnapshot(db, NOW, config);
    expect([...objects.keys()].sort()).toEqual([at(29), at(1), at(0)]);
  });

  it('⛔ never the newest, whatever its age: a month of failures must not leave none', () => {
    expect(expired([at(90), at(60)], NOW)).toEqual([at(90)]);
    expect(expired([at(90)], NOW)).toEqual([]);
  });

  /** ⛔ The live replica is in the same bucket. */
  it('⛔ never asks about, or touches, anything outside snapshots/', async () => {
    const replica = 'live/0000/0000000000000001-0000000000000001.ltx';
    objects.set(replica, Buffer.from('the live replica'));
    objects.set('snapshots/notes.txt', Buffer.from('not a snapshot'));
    objects.set(at(40), Buffer.from('x'));
    await takeSnapshot(db, NOW, config);
    expect([...objects.keys()].sort()).toEqual([replica, at(0), 'snapshots/notes.txt'].sort());
    await expect(deleteSnapshot(config, replica)).rejects.toThrow(/refusing/);
    await expect(putSnapshot(config, replica, Buffer.from('x'))).rejects.toThrow(/refusing/);
    expect(objects.get(replica)?.toString()).toBe('the live replica');
  });

  it('lists only snapshots, oldest first, and asks for nothing else', async () => {
    for (const key of [at(1), at(9), 'snapshots/notes.txt', 'live/x.ltx']) objects.set(key, Buffer.from('x'));
    expect((await listSnapshots(config)).map((object) => object.key)).toEqual([at(9), at(1)]);
    expect(requests.at(-1)!.path).toContain('prefix=snapshots%2F');
  });

  it('⛔ a failed upload deletes nothing', async () => {
    objects.set(at(40), Buffer.from('x'));
    objects.set(at(35), Buffer.from('x'));
    mangle = (method) => (method === 'PUT' ? { status: 500, body: '' } : null);
    await expect(takeSnapshot(db, NOW, config)).rejects.toThrow();
    expect(objects.size).toBe(2);
  });

  it('a name is a time, and nothing else is', () => {
    expect(snapshotTime(snapshotKey(NOW))).toBe(NOW);
    for (const key of ['snapshots/', 'snapshots/2026-13-45T999999Z.db.gz', 'x/snapshots/2026-12-22T180000Z.db.gz', 'snapshots/2026-12-22T180000Z.db.gz/../../live']) expect(snapshotTime(key)).toBeNull();
  });
});

it('runs once a day, from the job list the site really uses', () => {
  const job = RECURRING.find((candidate) => candidate.kind === 'snapshot');
  expect(job?.next(NOW)).toBe(NOW + 86_400);
});
