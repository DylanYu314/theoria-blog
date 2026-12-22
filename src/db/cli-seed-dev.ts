/**
 * Seeds a LOCAL database with a realistic corpus, for looking at /admin with
 * more than three posts in it.
 *
 * ⛔ Development only. It refuses to touch anything that is not a local file,
 * and it is never imported by the app.
 *
 * ⭐ Why this exists: issue #71's acceptance test is "write, publish, find it
 * again, edit it, and publish the edit, without consulting the documentation -
 * and it should hold at FIFTY posts, not at one". At three posts every list is
 * fine. A claim about fifty posts needs fifty posts.
 *
 *   DATABASE_URL=./tmp/stress.db npm run db:migrate
 *   DATABASE_URL=./tmp/stress.db npx tsx src/db/cli-seed-dev.ts
 *
 * ⚠️ The corpus and the writing routine live in `seed.ts` so a test can run
 * them (#98). This file is only the entry point and the refusal.
 */
import { SITE } from '@/site';
import { createClient } from './client';
import { assertSeedable } from './seed-guard';
import { adminUser } from './schema';
import { createSession } from '../auth/session';
import { RefusedToSeed } from './seed-guard';
import { TITLES, assertEmptyCorpus, resetCorpus, seedPosts } from './seed';

async function main(): Promise<void> {
  // ⛔ The guard. This writes fifty rows and mints a session; pointing it at
  // anything but a local file would be a very bad afternoon. It lives in its
  // own module so a test can import it without running this file.
  const url = assertSeedable({
    databaseUrl: process.env.DATABASE_URL,
    nodeEnv: process.env.NODE_ENV,
  });

  const db = createClient(url);
  const now = Math.floor(Date.now() / 1000);

  /**
   * ⛔ #91. Seeding on top of an existing corpus used to die on the first
   * colliding slug with a raw SqliteError, part-way through, leaving rows
   * behind. Either replace the corpus deliberately, or be told to.
   */
  const reset = process.argv.includes('--reset');
  if (reset) {
    const removed = resetCorpus(db);
    console.log(`--reset: removed ${removed} existing post${removed === 1 ? '' : 's'}`);
  } else {
    assertEmptyCorpus(db, url);
  }

  db.insert(adminUser).values({ id: 1, displayName: SITE.author }).onConflictDoNothing().run();

  const { seeded, counts, pinned, folders } = await seedPosts(db, TITLES, now);
  const session = createSession(db, 'full');

  console.log(`seeded ${seeded} posts into ${url}`);
  console.log(`  ${Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(', ')}`);
  /**
   * ⭐ #212. Said out loud, because a pinned post at the top of the home page
   * looks like a sorting bug if you do not know it is deliberate — and it is the
   * OLDEST published post, so it is the most surprising one to see first.
   */
  if (pinned) console.log(`  pinned (oldest published, so pinning is visible): ${pinned}`);
  // ⭐ #218. Two of these must 404 on the public side — said, so it is not read as a bug.
  console.log(`  folders: ${Object.entries(folders).map(([k, v]) => `${k} (${v})`).join(', ')}`);
  console.log('    "Drafts only" and "Empty" have no published post, so /folders/<slug> is a 404 for both');
  console.log('');
  /**
   * ⭐ #101. This used to print the raw cookie value and nothing else, and the
   * only documented way to use it was curl - which the Phase 2 acceptance test
   * explicitly does not accept. Hand-copying the token into dev tools is not a
   * way in either: I got it wrong twice.
   *
   * The URL is first because it is the one that needs no explanation. The
   * cookie stays for curl, which is how the guards drive the app.
   */
  console.log('sign in: start the dev server, then open');
  console.log('  http://localhost:3000/dev-sign-in');
  console.log('');
  console.log('⚠️ Chrome or Firefox - Safari refuses a Secure cookie on http://localhost,');
  console.log('   and the __Host- prefix requires Secure.');
  console.log('');
  console.log('for curl, or for a browser that will not co-operate:');
  console.log(`  __Host-blog_session=${session.token}`);
}

main().catch((error: unknown) => {
  // ⛔ A refusal is a message, not a stack trace. The stack was the whole
  // complaint in #91 - it buried the one sentence that says what to do.
  if (error instanceof RefusedToSeed) {
    console.error(error.message);
    process.exit(1);
  }
  console.error(error);
  process.exit(1);
});
