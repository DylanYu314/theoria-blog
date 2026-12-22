/**
 * Generates ten recovery codes and prints them ONCE.
 *
 * ⛔ Phase 0 is not done until these are printed and stored off-device. A
 * one-user passkey system is one lost laptop from permanent lockout, and this
 * is the cheapest possible moment to prevent that.
 *
 * Regenerating REPLACES every existing code - run it after a suspected leak,
 * and after redeeming one.
 *
 *   DATABASE_URL=/data/blog.db npm run auth:recovery-codes
 */
import { SITE } from '@/site';
import { createClient } from '@/db/client';
import { generateRecoveryCodes, unusedRecoveryCodeCount } from '@/auth/recovery';

// Wrapped in main() rather than using top-level await: tsx transforms this to
// CJS, where top-level await is not available.
async function main(): Promise<void> {
const url = process.env.DATABASE_URL ?? 'data/blog.dev.db';
const db = createClient(url);

const existing = unusedRecoveryCodeCount(db);
if (existing > 0 && process.argv[2] !== '--replace') {
  console.error(`${existing} unused recovery code(s) already exist for ${url}.`);
  console.error('Generating new ones invalidates every existing code.');
  console.error('Re-run with --replace if that is what you want.');
  process.exit(1);
}

const codes = await generateRecoveryCodes(db);

console.log('');
console.log(`  Recovery codes for ${SITE.name}`);
console.log(`  ${url}`);
console.log('  ' + '-'.repeat(46));
codes.forEach((code, i) => console.log(`   ${String(i + 1).padStart(2, ' ')}.  ${code}`));
console.log('  ' + '-'.repeat(46));
console.log('');
console.log('  Each code works ONCE and reaches only /admin/security -');
console.log('  register a new passkey, revoke the old one, regenerate.');
console.log('');
console.log('  PRINT THIS AND STORE IT OFF-DEVICE. It is not shown again,');
console.log('  and only the argon2id hashes are stored.');
console.log('');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
