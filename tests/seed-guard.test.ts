import { describe, expect, it } from 'vitest';
import { RefusedToSeed, assertSeedable } from '../src/db/seed-guard';

/**
 * ⭐ Issue #85. The seeder writes ~50 posts and mints a full session. Pointed at
 * anything but a local file it would be a very bad afternoon.
 *
 * ⛔ Asserted in BOTH directions. A guard that refused everything would look
 * identical to a guard that works, and would be useless - the seeder would
 * simply never run and the fifty-post claim would go back to being a guess.
 */

const local = { databaseUrl: './tmp/stress.db', nodeEnv: 'development' };

describe('⛔ the control - it lets a legitimate local database through', () => {
  /**
   * THE MOST IMPORTANT TEST HERE. Every refusal below is trivially satisfied by
   * `throw new Error()` on line one.
   */
  it('accepts a relative path', () => {
    expect(assertSeedable(local)).toBe('./tmp/stress.db');
  });

  it('accepts an absolute path', () => {
    expect(assertSeedable({ ...local, databaseUrl: '/home/me/blog/tmp/x.db' })).toBe(
      '/home/me/blog/tmp/x.db',
    );
  });

  it('accepts :memory:, which cannot outlive the process', () => {
    expect(assertSeedable({ ...local, databaseUrl: ':memory:' })).toBe(':memory:');
  });

  it('accepts an undefined NODE_ENV, which is what a bare shell has', () => {
    expect(assertSeedable({ databaseUrl: './tmp/x.db', nodeEnv: undefined })).toBe('./tmp/x.db');
  });
});

describe('what it refuses', () => {
  const refuses = (databaseUrl: string | undefined, nodeEnv = 'development') =>
    expect(() => assertSeedable({ databaseUrl, nodeEnv })).toThrow(RefusedToSeed);

  it('refuses NODE_ENV=production even for a local file', () => {
    refuses('./tmp/stress.db', 'production');
  });

  it('refuses a missing or empty DATABASE_URL', () => {
    refuses(undefined);
    refuses('');
    refuses('   ');
  });

  it('refuses anything with a URL scheme', () => {
    for (const url of [
      'https://blog.yoursite.example/db',
      'http://example.com/x.db',
      'libsql://something.turso.io',
      'postgres://user:pw@host/db',
      'file://host/path.db',
      // ⚠️ The point of matching a SCHEME rather than the literal "http": the
      // next one nobody thought of has to be refused too.
      'rqlite+https://node/db',
    ]) {
      refuses(url);
    }
  });

  it('refuses a protocol-relative path', () => {
    refuses('//evil.example.com/db');
  });
});

describe('the refusal says which rule it hit', () => {
  it('names production, so the fix is obvious', () => {
    expect(() => assertSeedable({ ...local, nodeEnv: 'production' })).toThrow(/NODE_ENV=production/);
  });

  it('names the offending URL, so I can see what it actually read', () => {
    expect(() =>
      assertSeedable({ ...local, databaseUrl: 'postgres://host/db' }),
    ).toThrow(/postgres:\/\/host\/db/);
  });
});
