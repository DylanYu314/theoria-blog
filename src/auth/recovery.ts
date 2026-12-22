import { randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { eq, isNull } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { Db } from '@/db/client';
import { recoveryCodes } from '@/db/schema';
import { nowSeconds } from './session';

/**
 * Ten codes, argon2id-hashed, shown exactly once.
 *
 * ⛔ Phase 0 is not done until these are generated, printed and stored
 * off-device. A one-user passkey system is one lost laptop from permanent
 * lockout, and this is the cheapest possible moment to prevent that.
 */

export const RECOVERY_CODE_COUNT = 10;

/** Crockford base32 without I, L, O, U - so a handwritten code is unambiguous. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function generateCode(): string {
  const bytes = randomBytes(10);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return `${out.slice(0, 5)}-${out.slice(5, 10)}`;
}

// Algorithm.Argon2id is an ambient const enum, which isolatedModules forbids
// importing. 2 is its value; asserted in the tests by reading the $argon2id$
// prefix out of a real hash rather than trusting this comment.
const ARGON2_OPTIONS = { algorithm: 2 } as const;

export function normalise(code: string): string {
  return code.trim().toUpperCase().replace(/[^0-9A-Z]/g, '');
}

/**
 * Replaces every existing code. Returns the plaintext codes, which are the only
 * time they exist anywhere - nothing stores them.
 */
export async function generateRecoveryCodes(db: Db, count = RECOVERY_CODE_COUNT): Promise<string[]> {
  const codes = Array.from({ length: count }, generateCode);
  const hashes = await Promise.all(codes.map((c) => hash(normalise(c), ARGON2_OPTIONS)));
  const now = nowSeconds();

  db.transaction((tx) => {
    tx.delete(recoveryCodes).run();
    for (const codeHash of hashes) {
      tx.insert(recoveryCodes).values({ id: ulid(), codeHash, createdAt: now }).run();
    }
  });

  return codes;
}

/**
 * Checks a submitted code against every unused hash and consumes it on success.
 *
 * ⚠️ Every candidate is checked even after a match, so the time taken does not
 * reveal how early in the list a valid code sat.
 */
export async function redeemRecoveryCode(db: Db, submitted: string): Promise<boolean> {
  const candidate = normalise(submitted);
  if (candidate.length === 0) return false;

  const rows = db.select().from(recoveryCodes).where(isNull(recoveryCodes.usedAt)).all();

  let matchedId: string | null = null;
  for (const row of rows) {
    const ok = await verify(row.codeHash, candidate).catch(() => false);
    if (ok && matchedId === null) matchedId = row.id;
  }

  if (!matchedId) return false;

  db.update(recoveryCodes)
    .set({ usedAt: nowSeconds() })
    .where(eq(recoveryCodes.id, matchedId))
    .run();

  return true;
}

export function unusedRecoveryCodeCount(db: Db): number {
  return db.select().from(recoveryCodes).where(isNull(recoveryCodes.usedAt)).all().length;
}
