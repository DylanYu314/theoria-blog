import { eq, lt, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { countryDaily, referrerDaily, viewDaily, viewUnique } from '@/db/schema';
import { utcDay } from './visitor-hash';

/**
 * ⭐ #289, §2.8. The daily totals the dashboard reads, from `view_unique`.
 *
 * ⚠️ HOURLY over today and yesterday, rather than the plan's "nightly": the same work,
 * and a dashboard never more than an hour behind. Each run RECOMPUTES the day — delete
 * and insert in one transaction — so running it twice changes nothing, and a view that
 * arrives late is counted on the next run.
 *
 * ⛔ Humans only in `views`, `referrer_daily` and `country_daily`; bots only in
 * `bot_views`. The Part 9 control holds by construction and is tested anyway:
 * sum(country_daily) == sum(view_daily.views) for every day.
 */

export const RAW_RETENTION_DAYS = 90;

export function rollupDay(db: Db, day: string): void {
  db.transaction((tx) => {
    tx.delete(viewDaily).where(eq(viewDaily.day, day)).run();
    tx.delete(referrerDaily).where(eq(referrerDaily.day, day)).run();
    tx.delete(countryDaily).where(eq(countryDaily.day, day)).run();

    tx.run(sql`
      INSERT INTO view_daily (day, post_id, views, bot_views)
      SELECT day, post_id, sum(is_bot = 0), sum(is_bot = 1) FROM view_unique WHERE day = ${day} GROUP BY post_id`);
    tx.run(sql`
      INSERT INTO referrer_daily (day, host, views)
      SELECT day, referrer_host, count(*) FROM view_unique WHERE day = ${day} AND is_bot = 0 GROUP BY referrer_host`);
    tx.run(sql`
      INSERT INTO country_daily (day, country, views)
      SELECT day, country, count(*) FROM view_unique WHERE day = ${day} AND is_bot = 0 GROUP BY country`);
  });
}

/**
 * ⛔ Raw rows older than 90 days go; the daily totals stay. ⚠️ Only TODAY and YESTERDAY
 * are ever recomputed, so a pruned day's totals can never be recomputed from nothing
 * and wiped.
 */
export function pruneRawViews(db: Db, now: number): number {
  return db.delete(viewUnique).where(lt(viewUnique.day, utcDay(now - RAW_RETENTION_DAYS * 86_400))).run().changes;
}

export function rollupRecent(db: Db, now: number): void {
  rollupDay(db, utcDay(now - 86_400));
  rollupDay(db, utcDay(now));
}
