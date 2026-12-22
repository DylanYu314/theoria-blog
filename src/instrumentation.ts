/**
 * ⭐ #288. Next calls `register` once when a server starts, before it handles a
 * request. The only thing started here is the job runner, and only in the Node
 * runtime — the proxy's runtime has no SQLite.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startJobRunner } = await import('./jobs/start');
    startJobRunner();
  }
}
