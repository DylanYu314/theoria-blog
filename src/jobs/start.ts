import { db } from '@/db/client';
import { ON_DEMAND, RECURRING } from './catalogue';
import { ensureScheduled, recoverInterrupted, runDue } from './runner';

/** Every 30 s: cheap (one indexed select when nothing is due), and never more than half a minute late. */
export const TICK_MS = 30_000;

const started = Symbol.for('theoria.jobRunner');

/**
 * ⭐ #288. Started once per server by src/instrumentation.ts.
 *
 * ⛔ Not during `next build` and not without a database — the build has no
 * DATABASE_URL by design (ADR-0001), and a runner that opened one there would make
 * the build need a database, which is exactly what the no-DATABASE_URL build step
 * exists to forbid.
 */
export function startJobRunner(env: Record<string, string | undefined> = process.env): boolean {
  if (!env.DATABASE_URL || env.NEXT_PHASE === 'phase-production-build') return false;
  const global = globalThis as Record<symbol, unknown>;
  if (global[started]) return false;
  global[started] = true;

  recoverInterrupted(db(), ON_DEMAND);
  ensureScheduled(db(), RECURRING, Math.floor(Date.now() / 1000));

  const tick = async () => {
    try {
      const result = await runDue(db(), RECURRING, Math.floor(Date.now() / 1000), ON_DEMAND);
      for (const failure of result.failed) console.error(`[jobs] ${failure.kind} failed: ${failure.error}`);
    } catch (error) {
      // ⚠️ Said, never swallowed: a runner that dies quietly is the timer that was installed and never ran.
      console.error('[jobs] the tick itself failed:', error instanceof Error ? error.message : error);
    }
  };
  setInterval(tick, TICK_MS).unref();
  setTimeout(tick, 5_000).unref();
  return true;
}
