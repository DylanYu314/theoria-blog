import { existsSync, writeFileSync } from 'node:fs';
import { createClient } from '@/db/client';
import { checkDatabase } from './check';
import { takeSnapshot, unpackSnapshot } from './snapshot';
import { backupConfig, getSnapshot, listSnapshots, snapshotTime } from './store';

/**
 * ⭐ #382. The daily copies, by hand. In the image, because the keys are on the droplet and
 * the droplet has no repo:
 *
 *   docker exec blog-prod-web-1 node /app/snapshot.cjs list
 *   docker exec blog-prod-web-1 node /app/snapshot.cjs take
 *   docker exec blog-prod-web-1 node /app/snapshot.cjs get latest /tmp/copy.db
 *   docker exec blog-prod-web-1 node /app/snapshot.cjs check /tmp/copy.db
 *
 * ⛔ Nothing here deletes, and `get` never writes over a file.
 */
const now = Math.floor(Date.now() / 1000);
const hoursOld = (key: string) => (now - snapshotTime(key)!) / 3600;

function bucket() {
  const config = backupConfig();
  if (!config) throw new Error('R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET are not all set');
  return config;
}

function report(path: string): void {
  const verdict = checkDatabase(path);
  console.log(`posts=${verdict.posts} published=${verdict.published} migrations=${verdict.migrations}`);
  for (const problem of verdict.problems) console.error(`⛔ ${problem}`);
  if (!verdict.ok) throw new Error(`${path} is not a database the blog could run from`);
  console.log('sound');
}

async function main([command, ...rest]: string[]): Promise<void> {
  if (command === 'list') {
    const found = await listSnapshots(bucket());
    for (const { key, size } of found) console.log(`${key}  ${(size / 1024).toFixed(0)} KB  ${hoursOld(key).toFixed(1)} hours old`);
    if (found.length === 0) throw new Error('there are no snapshots in the bucket');
    return;
  }
  if (command === 'take') {
    const url = process.env.DATABASE_URL;
    if (!url || !existsSync(url)) throw new Error('DATABASE_URL does not name a database');
    console.log(await takeSnapshot(createClient(url), now, bucket()));
    return;
  }
  if (command === 'get' && rest.length === 2) {
    const [which, path] = rest as [string, string];
    if (existsSync(path)) throw new Error(`${path} is already there, and this does not write over files`);
    const key = which === 'latest' ? (await listSnapshots(bucket())).at(-1)?.key : which;
    if (!key) throw new Error('there are no snapshots in the bucket');
    writeFileSync(path, await unpackSnapshot(await getSnapshot(bucket(), key)));
    console.log(`${key} (${hoursOld(key).toFixed(1)} hours old) is at ${path}`);
    report(path);
    return;
  }
  if (command === 'check' && rest.length === 1) return report(rest[0]!);
  throw new Error('usage: snapshot.cjs list | take | get <latest or a name from list> <new file> | check <file>');
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
