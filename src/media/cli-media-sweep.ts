import { rowUrls } from './row-urls';
import { openDatabase } from '@/db/client';
import { client, endpoint, mediaConfig, MediaNotConfigured } from './r2';
import {
  listingIsUnusable,
  parseListing,
  plan,
  keptKeys,
} from './media-sweep';
import type { BucketObject } from './media-sweep';

/**
 * ⭐ #219. What is in the media bucket that no post points at.
 *
 *   docker exec blog-prod-web-1 node /app/media-sweep.cjs            # dry run
 *   docker exec blog-prod-web-1 node /app/media-sweep.cjs --delete   # apply
 *
 * ⛔ A BUNDLE IN THE IMAGE, because the credential lives on the droplet and the droplet
 * has no repo, no tsx and no `src/`. The same reason the other three media checks are
 * bundles. A tool that only runs on my laptop cannot see the thing it checks.
 *
 * ⛔ DRY RUN BY DEFAULT. A deletion tool whose default is to delete is one you run
 * wrongly exactly once — ghcr-retention.sh's rule, and these bytes are worse than
 * GHCR's: an image there can be rebuilt from its tag, and a photograph cannot.
 */

const DELETE = process.argv.includes('--delete');
const ALLOW_EMPTY = process.argv.includes('--allow-empty-references');

const say = (message: string) => console.log(`[media-sweep] ${message}`);

const mib = (bytes: number) => `${(bytes / 1048576).toFixed(2)} MiB`;

/**
 * Every stored document, whatever its post's status.
 *
 * ⛔ NO STATUS FILTER, deliberately, and it is the opposite polarity from every other
 * query in this project. The public queries filter on `published` so a forgotten check
 * cannot leak a draft; here a forgotten row means an image gets DELETED. Reading fewer
 * rows is the dangerous direction, so this reads them all.
 */
function storedDocuments(path: string): unknown[] {
  const sqlite = openDatabase(path);
  try {
    const rows = sqlite.prepare('SELECT doc_json FROM post_translations').all() as {
      doc_json: string;
    }[];

    const documents: unknown[] = [];
    let unreadable = 0;
    for (const row of rows) {
      try {
        documents.push(JSON.parse(row.doc_json));
      } catch {
        unreadable += 1;
      }
    }

    /**
     * ⛔ A document that will not parse is a row whose images CANNOT be accounted for,
     * and carrying on would treat them as unreferenced. It is a refusal, not a warning.
     */
    if (unreadable > 0) {
      throw new Error(
        `${unreadable} of ${rows.length} stored documents did not parse. ` +
          'Their images cannot be accounted for, so nothing will be deleted.',
      );
    }

    say(`read ${documents.length} stored documents (every status)`);
    return documents;
  } finally {
    sqlite.close();
  }
}

/** Every object in the bucket, following continuation tokens to the end. */
async function everyObject(): Promise<BucketObject[]> {
  const config = mediaConfig();
  const aws = client(config);
  const base = `${endpoint(config)}/${config.bucket}`;

  const objects: BucketObject[] = [];
  let token: string | null = null;
  let pages = 0;

  do {
    const url = new URL(base);
    url.searchParams.set('list-type', '2');
    url.searchParams.set('max-keys', '1000');
    if (token) url.searchParams.set('continuation-token', token);

    const response = await aws.fetch(url.toString(), { method: 'GET' });
    const body = await response.text();

    /**
     * ⛔ A non-200 is FATAL, never "the bucket is empty". An error body parses to no
     * objects, and an empty listing and a refused listing look identical one level down
     * — which would mean sweeping a bucket nothing was ever read from.
     */
    if (!response.ok) {
      throw new Error(`LIST returned ${response.status}: ${body.slice(0, 300)}`);
    }

    const listing = parseListing(body);

    // ⛔ Truncated with no token: part of the bucket seen, no way to see the rest.
    if (listingIsUnusable(listing)) {
      throw new Error(
        'the listing was truncated with no continuation token, so only part of the ' +
          'bucket was read. Refusing to judge objects against a set they were never ' +
          'compared with.',
      );
    }

    objects.push(...listing.objects);
    token = listing.nextToken;
    pages += 1;
  } while (token !== null);

  say(`listed ${objects.length} objects across ${pages} page${pages === 1 ? '' : 's'}`);
  return objects;
}

async function main() {
  const path = process.env.DATABASE_URL;
  if (!path) {
    console.error('[media-sweep] DATABASE_URL is not set; nothing to compare the bucket with.');
    process.exit(2);
  }

  say(DELETE ? 'MODE: DELETE' : 'MODE: dry run');

  const documents = storedDocuments(path);
  const sqlite = openDatabase(path);
  const cards = rowUrls(sqlite);
  sqlite.close();
  const referenced = keptKeys(documents, cards);
  say(`${referenced.size} media keys referenced (originals, their variants, and ${cards.length} social cards and embed thumbnails)`);

  const objects = await everyObject();
  const result = plan(objects, referenced);

  say(`would keep   ${result.kept.length} objects, ${mib(result.keptBytes)}`);
  say(`would delete ${result.orphans.length} objects, ${mib(result.orphanBytes)}`);
  console.log('');

  /**
   * ⛔ THE CATASTROPHIC CASE, and it has its own gate. Nothing referenced while the
   * bucket is not empty means either there genuinely are no images in any post, or the
   * database read silently came back short — and those two look identical from here.
   * The second one deletes everything.
   *
   * ⚠️ The flag exists because the first case is real and legitimate, not to be reached
   * for when this fires unexpectedly.
   */
  if (referenced.size === 0 && objects.length > 0 && !ALLOW_EMPTY) {
    console.error(
      '[media-sweep] NOTHING is referenced and the bucket is not empty.\n' +
        '     That is either a blog with no images in any post, or a database read that\n' +
        '     came back short - and they look identical from here. Refusing.\n' +
        '     Pass --allow-empty-references if you have checked which it is.',
    );
    process.exit(1);
  }

  for (const object of result.kept) console.log(`  KEEP    ${object.key}`);
  for (const object of result.orphans) console.log(`  ORPHAN  ${object.key}  ${object.size} B`);
  console.log('');

  if (result.orphans.length === 0) {
    say('nothing to delete');
    return;
  }

  if (!DELETE) {
    say('DRY RUN - re-run with --delete to apply');
    return;
  }

  const config = mediaConfig();
  const aws = client(config);
  let deleted = 0;

  for (const object of result.orphans) {
    const url = `${endpoint(config)}/${config.bucket}/${object.key}`;
    const response = await aws.fetch(url, { method: 'DELETE' });
    // ⚠️ 204 is the success here, and 404 means somebody got there first - neither is
    // a reason to stop, and both are reasons to report.
    if (response.status !== 204 && response.status !== 404) {
      console.error(`[media-sweep] DELETE ${object.key} returned ${response.status}`);
      process.exit(1);
    }
    deleted += 1;
  }

  /**
   * ⛔ Report the number. A sweep that deleted nothing looks exactly like one that
   * worked, and the first symptom of it silently stopping is a storage bill.
   */
  say(`deleted ${deleted} objects, ${mib(result.orphanBytes)}`);

  /**
   * ⛔ VERIFY BY FETCHING, never by reading an exit code - and BOTH directions. A kept
   * object must still be there, and a deleted one must be gone. Either half alone is
   * satisfied by a sweep that did nothing.
   */
  const survivor = result.kept[0];
  if (survivor) {
    const check = await aws.fetch(`${endpoint(config)}/${config.bucket}/${survivor.key}`, {
      method: 'HEAD',
    });
    if (!check.ok) {
      console.error(`[media-sweep] ERROR: kept object ${survivor.key} is gone (${check.status})`);
      process.exit(1);
    }
    say(`kept object still present: ${survivor.key}`);
  } else {
    say('no kept objects to verify - the bucket held only orphans');
  }

  const gone = result.orphans[0]!;
  const absent = await aws.fetch(`${endpoint(config)}/${config.bucket}/${gone.key}`, {
    method: 'HEAD',
  });
  if (absent.ok) {
    console.error(`[media-sweep] ERROR: ${gone.key} still resolves after being deleted`);
    process.exit(1);
  }
  say(`deleted object is gone: ${gone.key}`);
}

main().catch((error) => {
  if (error instanceof MediaNotConfigured) {
    console.error(`[media-sweep] the media credentials are not configured: ${error.message}`);
    process.exit(2);
  }
  console.error('[media-sweep] could not complete:', error instanceof Error ? error.message : error);
  process.exit(3);
});
