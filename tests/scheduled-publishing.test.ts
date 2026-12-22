import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type BetterSqlite3 from 'better-sqlite3';
import type { Db } from '../src/db/client';

/**
 * ⭐ #318. Scheduled publishing: the time is stored, the job publishes through the same
 * path a click takes, and a post that cannot go out says so.
 */

const state = vi.hoisted(() => ({ db: undefined as Db | undefined }));
vi.mock('@/db/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/db/client')>();
  return { ...real, db: () => state.db! };
});

const { createClient, openDatabase } = await import('../src/db/client');
const { applyMigrations } = await import('../src/db/migrate');
const { savePost } = await import('../src/db/queries/publish');
const { getPublishedPost } = await import('../src/db/queries/posts');
const { renderPost } = await import('../src/render/publish');
const { performPublish, MIN_SCHEDULE_LEAD_SECONDS } = await import('../src/publish/perform');
const { publishDueScheduled } = await import('../src/publish/scheduled');
const { RECURRING } = await import('../src/jobs/catalogue');
const { ensureScheduled, runDue } = await import('../src/jobs/runner');

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'theoria-scheduled-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
  state.db = db;
});
afterEach(() => {
  vi.useRealTimers();
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const NOW = Date.UTC(2026, 9, 20, 12) / 1000;
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
async function scheduled(slug: string, at: number, tags?: Array<{ slug: string; name: string }>) {
  return savePost(db, {
    slug, locale: 'en', title: slug, docJson: doc(`${slug} words`), status: 'scheduled', scheduledFor: at,
    rendered: await renderPost(doc(`${slug} words`)), now: NOW - 3600, tags,
  });
}
const row = (slug: string) =>
  sqlite.prepare('SELECT status, scheduled_for AS scheduledFor, published_at AS publishedAt FROM posts WHERE slug = ?').get(slug) as {
    status: string;
    scheduledFor: number | null;
    publishedAt: number | null;
  };

describe('the time is stored with the status, and only with it', () => {
  it('a scheduled post keeps its time; it is not public', async () => {
    await scheduled('later', NOW + 600);
    expect(row('later')).toEqual({ status: 'scheduled', scheduledFor: NOW + 600, publishedAt: null });
    expect(getPublishedPost(db, 'later')).toBeNull();
  });

  it('⛔ a scheduled post with no time is refused', async () => {
    await expect(
      (async () =>
        savePost(db, { slug: 'x', locale: 'en', title: 'x', docJson: doc('x'), status: 'scheduled', rendered: await renderPost(doc('x')) }))(),
    ).rejects.toThrow(/needs a time/);
  });

  it('unscheduling (a draft save) clears the time — so the list never says "publishes" for a draft', async () => {
    const { id } = await scheduled('later', NOW + 600);
    savePost(db, { id, slug: 'later', locale: 'en', title: 'later', docJson: doc('x'), status: 'draft', rendered: await renderPost(doc('x')), now: NOW });
    expect(row('later')).toEqual({ status: 'draft', scheduledFor: null, publishedAt: null });
  });
});

describe('performPublish refuses a time that is not ahead', () => {
  const input = (scheduledFor?: number) => ({ slug: 'p', title: 'P', docJson: JSON.stringify(doc('p')), status: 'scheduled' as const, scheduledFor });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW * 1000);
  });

  it.each([
    ['no time', undefined, 'schedule-missing'],
    ['the past', NOW - 60, 'schedule-in-past'],
    ['less than a minute ahead', NOW + MIN_SCHEDULE_LEAD_SECONDS - 1, 'schedule-in-past'],
  ])('%s', async (_label, at, reason) => {
    expect(await performPublish(input(at))).toMatchObject({ ok: false, reason });
    expect(sqlite.prepare('SELECT count(*) AS c FROM posts').get()).toEqual({ c: 0 });
  });

  it('the control: a minute ahead is accepted and stored', async () => {
    expect(await performPublish(input(NOW + MIN_SCHEDULE_LEAD_SECONDS))).toMatchObject({ ok: true, status: 'scheduled' });
    expect(row('p').scheduledFor).toBe(NOW + MIN_SCHEDULE_LEAD_SECONDS);
  });
});

describe('⭐ the job publishes what is due, and only that', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW * 1000);
  });

  it('a due post goes public, with the time it ACTUALLY went out; one not yet due waits', async () => {
    await scheduled('due', NOW - 30);
    await scheduled('not-yet', NOW + 3600);
    expect(await publishDueScheduled(db, NOW)).toEqual(['due']);

    expect(row('due')).toEqual({ status: 'published', scheduledFor: null, publishedAt: NOW });
    expect(getPublishedPost(db, 'due')?.html).toContain('due words');
    expect(row('not-yet')).toEqual({ status: 'scheduled', scheduledFor: NOW + 3600, publishedAt: null }); // the control
  });

  it('⚠️ publishing on time changes the status and nothing else — the tags stay', async () => {
    await scheduled('tagged', NOW - 30, [{ slug: 'maths', name: 'Maths' }]);
    await publishDueScheduled(db, NOW);
    const tags = sqlite.prepare('SELECT t.slug FROM post_tags pt JOIN tags t ON t.id = pt.tag_id').all();
    expect(tags).toEqual([{ slug: 'maths' }]);
  });

  /**
   * ⛔ A post that cannot go out must SAY so — the job throws, the runner records it and
   * /api/health counts it. And the others still publish: one bad post does not hold up
   * the rest. The bad one is a stored document the renderer now refuses.
   */
  it('⛔ a post that cannot publish throws with its slug, after the rest went out', async () => {
    await scheduled('broken', NOW - 60);
    await scheduled('fine', NOW - 30);
    sqlite.prepare("UPDATE post_translations SET doc_json = ? WHERE title = 'broken'").run(JSON.stringify({ type: 'doc', content: [{ type: 'blink' }] }));
    await expect(publishDueScheduled(db, NOW)).rejects.toThrow(/broken:/);
    expect(row('fine').status).toBe('published');
    expect(row('broken').status).toBe('scheduled');
  });

  it('⭐ through the runner, as the container runs it', async () => {
    await scheduled('due', NOW - 30);
    ensureScheduled(db, RECURRING, NOW - 120);
    const result = await runDue(db, RECURRING, NOW);
    expect(result.failed).toEqual([]);
    expect(row('due').status).toBe('published');
    const next = sqlite.prepare("SELECT run_after AS at FROM jobs WHERE kind = 'scheduled' AND status = 'pending'").get() as { at: number };
    expect(next.at - NOW).toBeLessThanOrEqual(60); // every minute, not hourly
  });
});
