import { and, asc, eq, inArray, lte, notInArray, or, sql } from 'drizzle-orm';
import { ulid } from 'ulid';
import type { Db } from '@/db/client';
import { jobs } from '@/db/schema';

/**
 * ⭐ #288. Things that happen on a schedule, run inside the container from the
 * `jobs` table — which has existed since migration 0000 and had never been used.
 *
 * ⛔ Nothing on the droplet changes: no systemd unit, no cron. `src/instrumentation.ts`
 * starts one timer in the Next server; a restart re-arms it, and a job that came due
 * while the container was down runs on the first tick after.
 *
 * ⛔ A job that throws is never silent: it is marked with its error, retried with a
 * backoff, and counted in /api/health. Phase 4's salt deletion is the whole privacy
 * argument (§2.8), so its failing has to be something I can see.
 */

export type JobHandler = (db: Db, now: number, payload: string | null) => void | Promise<void>;

export interface Recurring {
  kind: string;
  /** When the next run is due, given that one just ran (or none ever has) at `now`. */
  next: (now: number) => number;
  handler: JobHandler;
}

/**
 * ⭐ #346. A job I asked for, once, with a payload. ⛔ ONE attempt: it may cost something,
 * and I am there to press the button again. Its failure is shown where I pressed it, so it
 * is not in /api/health, which is for things that stop happening with nobody watching.
 */
export interface OnDemand {
  kind: string;
  handler: JobHandler;
}

export const MAX_ATTEMPTS = 5;
/** 1, 2, 4, 8 minutes. */
export const backoffSeconds = (attempts: number) => 60 * 2 ** Math.max(0, attempts - 1);

/**
 * Makes sure every recurring kind has exactly one pending job. ⚠️ Run on every tick,
 * so a job deleted by hand, or one that ran out of attempts, comes back on schedule
 * rather than stopping for good with nothing to say so.
 */
export function ensureScheduled(db: Db, recurring: readonly Recurring[], now: number): void {
  for (const job of recurring) {
    const waiting = db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.kind, job.kind), sql`${jobs.status} IN ('pending', 'running')`))
      .get();
    if (waiting) continue;
    /**
     * ⚠️ A kind that has NEVER run is due now, not an interval from now. Measured on a
     * real `next start`: scheduling the first housekeeping an hour out left an expired
     * session in place for that hour — and that would be the state after every deploy
     * of a fresh database.
     */
    const ever = db.select({ id: jobs.id }).from(jobs).where(eq(jobs.kind, job.kind)).get();
    db.insert(jobs).values({ id: ulid(), kind: job.kind, status: 'pending', runAfter: ever ? job.next(now) : now }).run();
  }
}

export interface TickResult {
  ran: string[];
  failed: { kind: string; error: string }[];
}

/**
 * Runs every job that is due, oldest first, one at a time.
 *
 * ⚠️ CLAIMED before it runs — `UPDATE … SET status = 'running' WHERE status = 'pending'`
 * and only the row that update changed is run — so two ticks can never run one job
 * twice, even if a slow job overlaps the next tick.
 */
export async function runDue(db: Db, recurring: readonly Recurring[], now: number, onDemand: readonly OnDemand[] = []): Promise<TickResult> {
  const handlers = new Map([...recurring, ...onDemand].map((job) => [job.kind, job.handler] as const));
  const once = new Set(onDemand.map((job) => job.kind));
  const due = db
    .select()
    .from(jobs)
    .where(and(eq(jobs.status, 'pending'), lte(jobs.runAfter, now)))
    .orderBy(asc(jobs.runAfter))
    .all();
  const result: TickResult = { ran: [], failed: [] };

  for (const job of due) {
    const claimed = db
      .update(jobs)
      .set({ status: 'running', attempts: job.attempts + 1 })
      .where(and(eq(jobs.id, job.id), eq(jobs.status, 'pending')))
      .run();
    if (claimed.changes !== 1) continue;

    const handler = handlers.get(job.kind);
    try {
      if (!handler) throw new Error(`no handler for job kind "${job.kind}"`);
      await handler(db, now, job.payload);
      db.update(jobs).set({ status: 'done', lastError: null }).where(eq(jobs.id, job.id)).run();
      result.ran.push(job.kind);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const attempts = job.attempts + 1;
      db.update(jobs)
        .set(
          once.has(job.kind) || attempts >= MAX_ATTEMPTS
            ? { status: 'failed', lastError: message }
            : { status: 'pending', lastError: message, runAfter: now + backoffSeconds(attempts) },
        )
        .where(eq(jobs.id, job.id))
        .run();
      result.failed.push({ kind: job.kind, error: message });
    }
  }

  ensureScheduled(db, recurring, now);
  return result;
}

/**
 * ⚠️ A job left `running` when the process died is not running — nothing is. Put back
 * to pending at start-up, which is safe because there is one process, and the claim
 * above stops it running twice once there is.
 *
 * ⛔ #346. Except a job I asked for: it may be what killed the process, and starting it
 * again by itself would do it, and pay for it, at every restart.
 */
export function recoverInterrupted(db: Db, onDemand: readonly OnDemand[] = []): number {
  for (const { kind } of onDemand) {
    db.update(jobs)
      .set({ status: 'failed', lastError: 'the site restarted while it was working — try again' })
      .where(and(eq(jobs.status, 'running'), eq(jobs.kind, kind)))
      .run();
  }
  return db.update(jobs).set({ status: 'pending' }).where(eq(jobs.status, 'running')).run().changes;
}

/** Done jobs are history nobody reads; a week of them is enough to see a pattern. */
export function pruneFinished(db: Db, now: number, onDemand: readonly string[] = []): number {
  const over = onDemand.length > 0 ? or(eq(jobs.status, 'done'), and(eq(jobs.status, 'failed'), inArray(jobs.kind, [...onDemand]))) : eq(jobs.status, 'done');
  return db
    .delete(jobs)
    .where(and(over, lte(jobs.createdAt, now - 7 * 86_400)))
    .run().changes;
}

export interface JobHealth {
  /** Jobs out of attempts. Each is something that stopped happening. */
  failed: number;
  /** How late the most overdue pending job is, or null when nothing is late. ⚠️ A runner that is not running shows here. */
  overdueSeconds: number | null;
  /** The last error any job recorded, so health says WHAT failed. */
  lastError: string | null;
}

/** A job is "late" a minute past its time: a tick is every 30 s, so later than that is a runner not running. */
export const LATE_AFTER_SECONDS = 60;

export function jobHealth(db: Db, now: number, onDemand: readonly string[] = []): JobHealth {
  const watched = onDemand.length > 0 ? notInArray(jobs.kind, [...onDemand]) : undefined;
  const failed = db.select({ n: sql<number>`count(*)` }).from(jobs).where(and(eq(jobs.status, 'failed'), watched)).get()?.n ?? 0;
  const oldest = db
    .select({ runAfter: jobs.runAfter })
    .from(jobs)
    .where(eq(jobs.status, 'pending'))
    .orderBy(asc(jobs.runAfter))
    .get();
  const overdue = oldest ? now - oldest.runAfter : 0;
  const lastError =
    db
      .select({ lastError: jobs.lastError })
      .from(jobs)
      .where(and(sql`${jobs.lastError} IS NOT NULL`, watched))
      .orderBy(sql`${jobs.createdAt} DESC`)
      .get()?.lastError ?? null;
  return { failed, overdueSeconds: overdue > LATE_AFTER_SECONDS ? overdue : null, lastError };
}
