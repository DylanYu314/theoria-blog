import { deleteExpiredSessions } from '@/auth/session';
import { deleteExpiredChallenges } from '@/auth/webauthn';
import { pruneFinished } from './runner';
import { deleteExpiredSalts } from '@/analytics/visitor-hash';
import { deleteExpiredLikeSalts } from '@/analytics/likes';
import { publishDueScheduled } from '@/publish/scheduled';
import { thinRevisions } from '@/db/queries/revisions';
import { emptyExpiredTrash } from '@/db/queries/trash';
import { pruneRawViews, rollupRecent } from '@/analytics/rollup';
import { takeSnapshot } from '@/backup/snapshot';
import { runTranslation } from '@/translate/job';
import { ON_DEMAND_KINDS, TRANSLATE } from './kinds';
import type { OnDemand, Recurring } from './runner';

/**
 * ⭐ #288. Every recurring job, in one list.
 *
 * `housekeeping` is the first, and it is overdue: `deleteExpiredSessions` and
 * `deleteExpiredChallenges` were written in Phase 0 and NOTHING called either — a
 * mechanism with no way in. Expired sessions and sign-in challenges have been
 * accumulating since the site went live.
 */
export const HOUR = 3600;

export const MINUTE = 60;

export const DAY = 24 * HOUR;

/** ⭐ #346. Jobs I ask for by pressing something. */
export const ON_DEMAND: readonly OnDemand[] = [{ kind: TRANSLATE, handler: runTranslation }];

export const RECURRING: readonly Recurring[] = [
  /**
   * ⭐ #318. Every minute, so a post goes up within about a minute and a half of its
   * time (the runner ticks every 30 s). Cheap when nothing is due: one indexed select.
   */
  {
    kind: 'scheduled',
    next: (now) => now + MINUTE,
    handler: async (db, now) => {
      await publishDueScheduled(db, now);
    },
  },
  {
    kind: 'housekeeping',
    next: (now) => now + HOUR,
    handler: (db, now) => {
      deleteExpiredSessions(db, now);
      deleteExpiredChallenges(db, now);
      pruneFinished(db, now, ON_DEMAND_KINDS);
      // ⭐ #317, §2.2: all revisions for 90 days, then the last of each day.
      thinRevisions(db, now);
      // ⭐ #320. Trash older than 30 days is deleted for good. It was unpublished when it
      // was trashed, so nothing at the edge holds it and there is nothing to purge.
      emptyExpiredTrash(db, now);
    },
  },
  /**
   * ⭐ #289. ⛔ The salt deletion is the privacy argument (§2.8), so it runs FIRST,
   * before anything that could throw and stop the job half way.
   */
  {
    kind: 'views',
    next: (now) => now + HOUR,
    handler: (db, now) => {
      deleteExpiredSalts(db, now);
      // ⭐ #290. Likes' own salts, per 30-day epoch — also a privacy deletion, so also first.
      deleteExpiredLikeSalts(db, now);
      rollupRecent(db, now);
      pruneRawViews(db, now);
    },
  },
  /** ⭐ #381. The backup: Litestream copies deletes too, and these copies do not change. */
  {
    kind: 'snapshot',
    next: (now) => now + DAY,
    handler: async (db, now) => {
      await takeSnapshot(db, now);
    },
  },
];
