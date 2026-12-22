/**
 * Proves the media token is scoped, from inside the container. Issue #109.
 *
 *   docker exec blog-prod-web-1 node /app/r2-scope-check.cjs
 *
 * ⛔ A BUNDLE IN THE IMAGE, not a script in the repo. There is no repo on the
 * droplet, no tsx and no src/ — the same fact that made the recovery-codes
 * command unrunnable where it mattered, twice. A check that can only run on my
 * laptop cannot see the credential, which lives in .env.prod on the droplet.
 *
 * ⚠️ It exits NON-ZERO when the token is wrong in either direction, so it can be
 * read by a machine as well as by me.
 */
import { MediaNotConfigured, checkScope, mediaConfig } from './r2';

const backupBucket = (process.env.R2_BUCKET ?? '').trim();

async function main(): Promise<number> {
  let config;
  try {
    config = mediaConfig();
  } catch (error) {
    if (error instanceof MediaNotConfigured) {
      console.error(`⛔ ${error.message}`);
      console.error('   These live in .env.prod, and the container reads it at creation —');
      console.error('   editing the file does not reach a running container.');
      return 2;
    }
    throw error;
  }

  if (!backupBucket) {
    // ⛔ Without this the denial probe has no target and the whole check becomes
    // "the token can write", which is the half that was never in doubt.
    console.error('⛔ R2_BUCKET is unset, so there is no backup bucket to be refused by.');
    console.error('   Refusing to report a scope verdict from half a test.');
    return 2;
  }

  if (backupBucket === config.bucket) {
    console.error(`⛔ MEDIA_R2_BUCKET and R2_BUCKET are both "${backupBucket}".`);
    console.error('   Media and backups must not share a bucket - see ADR/§2.4.');
    return 2;
  }

  console.log(`media bucket : ${config.bucket}`);
  console.log(`backup bucket: ${backupBucket}`);
  console.log(`public host  : ${config.publicHost}\n`);

  const { allowed, denied, pass } = await checkScope(config, backupBucket);

  for (const probe of allowed) {
    console.log(`${probe.ok ? '✅' : '⛔'} ${probe.what} → ${probe.status}`);
  }
  console.log(`${!denied.ok ? '✅' : '⛔'} ${denied.what} → ${denied.status}`);

  if (pass) {
    console.log('\n⭐ scoped correctly: it can write to media, and the backup bucket refuses it.');
    return 0;
  }

  if (denied.ok) {
    console.error('\n⛔ THE TOKEN IS OVER-SCOPED. It can read the Litestream bucket.');
    console.error('   Revoke it and make a new one scoped to the media bucket only.');
  }
  if (allowed.some((p) => !p.ok)) {
    console.error('\n⛔ The token cannot do its own job on the media bucket.');
  }
  return 1;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error('⛔ the scope check could not complete:', error);
    process.exit(3);
  },
);
