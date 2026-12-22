import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createClient, openDatabase } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { recoveryCodes } from '../src/db/schema';
import {
  RECOVERY_CODE_COUNT,
  generateCode,
  generateRecoveryCodes,
  normalise,
  redeemRecoveryCode,
  unusedRecoveryCodeCount,
} from '../src/auth/recovery';
import type { Db } from '../src/db/client';

let dir: string;
let db: Db;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-rec-'));
  const path = join(dir, 'test.db');
  applyMigrations(openDatabase(path));
  db = createClient(path);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('code format', () => {
  it('is readable when handwritten', () => {
    // Crockford base32: no I, L, O or U, so a printed code cannot be misread as
    // 1/0. These codes get written on paper and typed back months later.
    const code = generateCode();
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(code).not.toMatch(/[ILOU]/);
  });

  it('is different every time', () => {
    const codes = new Set(Array.from({ length: 50 }, generateCode));
    expect(codes.size).toBe(50);
  });

  it('normalises the way a human would retype it', () => {
    expect(normalise(' abc de-fghjk ')).toBe('ABCDEFGHJK');
  });
});

describe('generation', () => {
  it('creates ten codes and stores only hashes', async () => {
    const codes = await generateRecoveryCodes(db);
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);

    const rows = db.select().from(recoveryCodes).all();
    expect(rows).toHaveLength(RECOVERY_CODE_COUNT);

    // ⛔ argon2id, asserted by reading the real hash rather than trusting the
    // options object - the algorithm is passed as a numeric constant.
    for (const row of rows) expect(row.codeHash.startsWith('$argon2id$')).toBe(true);

    // No plaintext anywhere in the table.
    const dump = JSON.stringify(rows);
    for (const code of codes) expect(dump).not.toContain(normalise(code));
  });

  it('replaces previous codes rather than adding to them', async () => {
    const first = await generateRecoveryCodes(db);
    await generateRecoveryCodes(db);
    expect(db.select().from(recoveryCodes).all()).toHaveLength(RECOVERY_CODE_COUNT);
    // The old codes must stop working - regenerating is what you do after a
    // suspected leak.
    expect(await redeemRecoveryCode(db, first[0]!)).toBe(false);
  });
});

describe('redemption', () => {
  it('accepts a valid code', async () => {
    const codes = await generateRecoveryCodes(db);
    expect(await redeemRecoveryCode(db, codes[3]!)).toBe(true);
  });

  it('accepts it however it was retyped', async () => {
    const codes = await generateRecoveryCodes(db);
    expect(await redeemRecoveryCode(db, `  ${codes[0]!.toLowerCase()}  `)).toBe(true);
  });

  // The control. Without these, a function returning true unconditionally would
  // pass every test above.
  it('rejects a code that was never issued', async () => {
    await generateRecoveryCodes(db);
    expect(await redeemRecoveryCode(db, 'ZZZZZ-ZZZZZ')).toBe(false);
  });

  it('rejects an empty submission', async () => {
    await generateRecoveryCodes(db);
    expect(await redeemRecoveryCode(db, '   ')).toBe(false);
  });

  it('rejects the same code twice - single use', async () => {
    const codes = await generateRecoveryCodes(db);
    expect(await redeemRecoveryCode(db, codes[0]!)).toBe(true);
    expect(await redeemRecoveryCode(db, codes[0]!)).toBe(false);
  });

  it('leaves the other nine usable', async () => {
    const codes = await generateRecoveryCodes(db);
    await redeemRecoveryCode(db, codes[0]!);
    expect(unusedRecoveryCodeCount(db)).toBe(RECOVERY_CODE_COUNT - 1);
    expect(await redeemRecoveryCode(db, codes[1]!)).toBe(true);
  });

  it('rejects everything when no codes exist', async () => {
    expect(await redeemRecoveryCode(db, 'ABCDE-FGHJK')).toBe(false);
  });
});
