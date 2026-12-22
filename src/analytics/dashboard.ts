import { and, count, desc, eq, gte, lte, sql, sum } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { countryDaily, likes, postTranslations, posts, referrerDaily, viewDaily } from '@/db/schema';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import { utcDay } from './visitor-hash';

/**
 * ⭐ #291, §2.8. What /admin/analytics reads — the daily rollups, never the raw rows.
 *
 * ⛔ ADMIN ONLY. Nothing under src/app/(public) may import this file; a test walks the
 * import graph to hold that, because the privacy page promises no view count is ever
 * shown to a reader.
 *
 * ⚠️ The rollup runs hourly, so today can be up to an hour behind. The page says so.
 */

export const WINDOWS = [7, 30, 90] as const;

/** Now, in unix seconds. Here rather than in the page: a component that reads the clock while rendering is impure. */
export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
export type Window = (typeof WINDOWS)[number];
export const BOT_SILENCE_DAYS = 7;

export interface DayCount {
  day: string;
  views: number;
  botViews: number;
}

/** The `days` most recent UTC days, oldest first, ending today. */
export function daysEnding(now: number, days: number): string[] {
  return Array.from({ length: days }, (_, i) => utcDay(now - (days - 1 - i) * 86_400));
}

/** Every day in the window, with a zero for a day that had nothing — a gap is data too. */
export function viewsOverTime(db: Db, now: number, days: Window): DayCount[] {
  const window = daysEnding(now, days);
  const rows = db
    .select({ day: viewDaily.day, views: sum(viewDaily.views), botViews: sum(viewDaily.botViews) })
    .from(viewDaily)
    .where(and(gte(viewDaily.day, window[0]!), lte(viewDaily.day, window.at(-1)!)))
    .groupBy(viewDaily.day)
    .all();
  const byDay = new Map(rows.map((r) => [r.day, r]));
  return window.map((day) => ({
    day,
    views: Number(byDay.get(day)?.views ?? 0),
    botViews: Number(byDay.get(day)?.botViews ?? 0),
  }));
}

export interface Ranked {
  key: string;
  label: string;
  value: number;
}

function titleJoin() {
  return and(eq(postTranslations.postId, posts.id), eq(postTranslations.locale, DEFAULT_LOCALE));
}

export function topPosts(db: Db, now: number, days: Window, limit = 10): Ranked[] {
  const window = daysEnding(now, days);
  return db
    .select({ key: posts.slug, label: postTranslations.title, value: sum(viewDaily.views) })
    .from(viewDaily)
    .innerJoin(posts, eq(posts.id, viewDaily.postId))
    .innerJoin(postTranslations, titleJoin())
    .where(and(gte(viewDaily.day, window[0]!), lte(viewDaily.day, window.at(-1)!)))
    .groupBy(viewDaily.postId)
    .orderBy(desc(sum(viewDaily.views)))
    .limit(limit)
    .all()
    .map((r) => ({ key: r.key, label: r.label, value: Number(r.value ?? 0) }))
    .filter((r) => r.value > 0);
}

/** ⛔ Hosts only — the rollup never had more. An empty host is a visit with no referrer. */
export function topReferrers(db: Db, now: number, days: Window, limit = 10): Ranked[] {
  const window = daysEnding(now, days);
  return db
    .select({ host: referrerDaily.host, value: sum(referrerDaily.views) })
    .from(referrerDaily)
    .where(and(gte(referrerDaily.day, window[0]!), lte(referrerDaily.day, window.at(-1)!)))
    .groupBy(referrerDaily.host)
    .orderBy(desc(sum(referrerDaily.views)))
    .limit(limit)
    .all()
    .map((r) => ({ key: r.host, label: r.host || '(none — typed, bookmarked or an app)', value: Number(r.value ?? 0) }));
}

export function countries(db: Db, now: number, days: Window, limit = 15): Ranked[] {
  const window = daysEnding(now, days);
  return db
    .select({ country: countryDaily.country, value: sum(countryDaily.views) })
    .from(countryDaily)
    .where(and(gte(countryDaily.day, window[0]!), lte(countryDaily.day, window.at(-1)!)))
    .groupBy(countryDaily.country)
    .orderBy(desc(sum(countryDaily.views)))
    .limit(limit)
    .all()
    .map((r) => ({
      key: r.country,
      label: r.country === 'XX' ? 'XX (unknown)' : r.country === 'T1' ? 'T1 (Tor)' : r.country,
      value: Number(r.value ?? 0),
    }));
}

/** Likes are not rolled up: they are few, and every one is a row a reader chose to make. */
export function likesByPost(db: Db, limit = 10): { total: number; posts: Ranked[] } {
  const total = db.select({ n: count() }).from(likes).get()!.n;
  const top = db
    .select({ key: posts.slug, label: postTranslations.title, value: count() })
    .from(likes)
    .innerJoin(posts, eq(posts.id, likes.postId))
    .innerJoin(postTranslations, titleJoin())
    .groupBy(likes.postId)
    .orderBy(desc(count()))
    .limit(limit)
    .all();
  return { total, posts: top.map((r) => ({ key: r.key, label: r.label, value: r.value })) };
}

export type BotControl =
  | { state: 'no-data' }
  /** Not every one of the last seven days had a view: a zero does not mean anything. */
  | { state: 'too-few'; excluded: number; daysWithViews: number }
  | { state: 'ok'; excluded: number }
  /** ⛔ Seven days, each with a view, and not one bot: the filter is worth checking. */
  | { state: 'silent'; excluded: number };

/**
 * ⭐ §2.8: *"show 'excluded: N' — that number is the control; if it is zero for a week
 * the filter is broken, not the internet."*
 *
 * ⛔ #355. A week of DATA, not a week of calendar. This used to count days since the first
 * view EVER, so an old view and a week in which nobody came raised the alarm: my own
 * screen, 2026-12-22, with no post published. Now every one of the seven days needs a
 * view. A monitor that always fires looks identical to a broken one.
 */
export function botControl(db: Db, now: number): BotControl {
  const first = db.select({ day: sql<string | null>`min(${viewDaily.day})` }).from(viewDaily).get()?.day ?? null;
  if (first === null) return { state: 'no-data' };

  const window = daysEnding(now, BOT_SILENCE_DAYS);
  const perDay = db
    .select({ bots: sum(viewDaily.botViews) })
    .from(viewDaily)
    .where(and(gte(viewDaily.day, window[0]!), lte(viewDaily.day, window.at(-1)!)))
    .groupBy(viewDaily.day)
    .having(sql`sum(${viewDaily.views} + ${viewDaily.botViews}) > 0`)
    .all();
  const excluded = perDay.reduce((n, day) => n + Number(day.bots ?? 0), 0);
  if (excluded === 0 && perDay.length < BOT_SILENCE_DAYS) return { state: 'too-few', excluded, daysWithViews: perDay.length };
  return excluded === 0 ? { state: 'silent', excluded } : { state: 'ok', excluded };
}

/**
 * ⭐ Part 9's Phase 4 acceptance, on the page: `sum(country_daily) == view_daily` for
 * every day. A day where they differ is the geo path silently losing rows.
 */
export function countryMismatches(db: Db, now: number, days: Window): Array<{ day: string; views: number; byCountry: number }> {
  const window = daysEnding(now, days);
  const views = new Map(viewsOverTime(db, now, days).map((d) => [d.day, d.views]));
  const byCountry = new Map(
    db
      .select({ day: countryDaily.day, n: sum(countryDaily.views) })
      .from(countryDaily)
      .where(and(gte(countryDaily.day, window[0]!), lte(countryDaily.day, window.at(-1)!)))
      .groupBy(countryDaily.day)
      .all()
      .map((r) => [r.day, Number(r.n ?? 0)]),
  );
  return window
    .map((day) => ({ day, views: views.get(day) ?? 0, byCountry: byCountry.get(day) ?? 0 }))
    .filter((d) => d.views !== d.byCountry);
}
