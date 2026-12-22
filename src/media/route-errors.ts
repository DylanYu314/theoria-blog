import { NextResponse } from 'next/server';

/**
 * ⭐ #197. What an UNEXPECTED failure says.
 *
 * ⛔ Both media routes used to end their catch with `throw error`, and Next
 * turns an unhandled throw into a 500 with an EMPTY body. So every failure that
 * was not one of the named classes arrived in the editor as a status code and
 * nothing else — while the message existed the whole time: `getObject` throws
 * `could not read <key> from <bucket>: 403`, and sharp's own errors are wrapped
 * with their text.
 *
 * ⛔ THE MESSAGE IS RETURNED, not only logged, and that is safe for one specific
 * reason: `requireAdmin()` has already run, guard 2 asserts it, and there is one
 * user. Logging alone would make `docker logs` on the droplet the only way to
 * find out why my own editor did not work.
 *
 * ⚠️ 500 stays 500. A read failure from R2 is not a client error, and turning it
 * into a 4xx to make the message read better would be lying about whose fault it
 * is.
 */
export function unexpectedMediaFailure(what: string, error: unknown): NextResponse {
  const message = error instanceof Error ? error.message : String(error);
  // ⚠️ Logged as well, because the stack is worth having and is not worth sending.
  console.error(`[media] ${what} failed`, error);
  return NextResponse.json({ error: `${what} failed: ${message}` }, { status: 500 });
}
