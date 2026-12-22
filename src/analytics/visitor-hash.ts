import { createHmac, randomBytes } from 'node:crypto';
import { eq, lte } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { visitorSalts } from '@/db/schema';

/**
 * ⭐ #289, §2.8. Who a visitor is, for one day, without a cookie and without keeping
 * their address.
 *
 *     visitor_hash = hmac_sha256(salt_for(day), ip + '|' + user_agent).slice(0, 16)
 *
 * ⛔ The address is used here, in memory, and NOWHERE else: this function takes it and
 * returns a hash, and nothing in src/analytics writes it. The test dumps every table
 * after recording a view and looks for it.
 *
 * ⛔ The salt is deleted 48 hours after its day began (SALT_LIFETIME_SECONDS), so at most
 * an hour later than that, the job running hourly. After
 * that, a hash cannot be recomputed from an address — so it cannot be checked against
 * one either — and two days' hashes of the same visitor cannot be matched.
 */

export const SALT_LIFETIME_SECONDS = 48 * 3600;

export function utcDay(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

/** Today's salt, made on first use. ⚠️ INSERT OR IGNORE then read, so two first views at once agree on one salt. */
export function saltFor(db: Db, day: string): string {
  db.insert(visitorSalts).values({ day, salt: randomBytes(32).toString('hex') }).onConflictDoNothing().run();
  return db.select({ salt: visitorSalts.salt }).from(visitorSalts).where(eq(visitorSalts.day, day)).get()!.salt;
}

export function visitorHash(salt: string, ip: string, userAgent: string): string {
  return createHmac('sha256', Buffer.from(salt, 'hex')).update(`${ip}|${userAgent}`).digest('hex').slice(0, 16);
}

/**
 * Deletes every salt whose day began more than 48 hours ago. Run hourly by the job
 * runner, so a salt outlives its limit by at most an hour.
 */
export function deleteExpiredSalts(db: Db, now: number): number {
  /**
   * ⛔ `<=`, not `<`. A day's salt is gone once 48 hours have passed since that day
   * BEGAN. With `<` it would survive until 48 hours after the day ENDED — 72 hours after
   * the first hash it made — which I wrote first and caught by working one case through
   * by hand. The test pins both edges: 47 hours in it is kept, 48 hours in it is gone.
   */
  const lastExpiredDay = utcDay(now - SALT_LIFETIME_SECONDS);
  return db.delete(visitorSalts).where(lte(visitorSalts.day, lastExpiredDay)).run().changes;
}
