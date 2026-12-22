import { NextResponse } from 'next/server';
import { openDatabase } from '@/db/client';
import { buildHealth } from '@/lib/health';
import { readLitestreamHealth } from '@/lib/litestream';

/**
 * ⛔ force-dynamic is load-bearing. If this route were prerendered, `commit` and
 * `startedAt` would be frozen at build time and guard 1 - which proves that
 * publishing a post restarts nothing - would be comparing two constants and
 * measuring nothing.
 */
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const url = process.env.DATABASE_URL;

  if (!url) {
    return NextResponse.json(
      { status: 'degraded', error: 'DATABASE_URL is not set' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let sqlite;
  try {
    sqlite = openDatabase(url);
    const litestream = await readLitestreamHealth(url);
    const health = buildHealth(sqlite, process.env, litestream);
    return NextResponse.json(health, {
      status: health.status === 'ok' ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    return NextResponse.json(
      { status: 'degraded', error: error instanceof Error ? error.message : 'unknown error' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  } finally {
    sqlite?.close();
  }
}
