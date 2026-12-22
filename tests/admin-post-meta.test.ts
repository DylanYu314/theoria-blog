import { describe, expect, it } from 'vitest';
import { NO_SCHEDULE_TEXT, formatAdminDate, postMetaLine } from '../src/admin/postMeta';
import type { AdminPostListItem } from '../src/db/queries/posts';

/**
 * ⭐ Issue #83. A scheduled post showed only "edited 11 Sept 2025" - the one
 * fact that matters, when it goes live, was absent. Not a display bug:
 * `scheduledFor` was not selected by the query at all.
 */

/**
 * ⚠️ MIDDAY UTC, deliberately. formatAdminDate renders in LOCAL time, so a
 * timestamp near midnight would format as a different day depending on where
 * the test runs - green on my laptop, red in CI, for no real reason.
 */
const at = (iso: string) => Math.floor(Date.parse(`${iso}T12:00:00Z`) / 1000);

const base: AdminPostListItem = {
  id: '01ABCDEF',
  slug: 'a-post',
  status: 'draft',
  title: 'A post',
  summary: null,
  wordCount: 205,
  publishedAt: null,
  scheduledFor: null,
  trashedAt: null,
  createdAt: 1_700_000_000,
  updatedAt: at('2026-09-11'),
};

describe('the parts every post has', () => {
  it('⛔ the control - the line is actually built', () => {
    // Without this, "does not contain publishes" passes on an empty string.
    const line = postMetaLine(base);
    expect(line).toContain('/a-post');
    expect(line).toContain('205 words');
    expect(line).toContain('edited 11 Sept 2026');
  });
});

describe('a scheduled post', () => {
  /**
   * ⚠️ `now` is passed explicitly. These used to rely on 14 Oct 2026 being in the
   * future — true when written, false on the 20th — and #318 made the line depend on
   * the clock. A test that goes red on a calendar date is measuring the calendar.
   */
  const BEFORE = at('2026-10-01');

  it('⭐ says when it publishes, to the minute', () => {
    const line = postMetaLine({ ...base, status: 'scheduled', scheduledFor: at('2026-10-14') }, BEFORE);
    expect(line).toContain('publishes 14 Oct 2026');
    expect(line).toMatch(/publishes 14 Oct 2026, \d\d:\d\d/);
  });

  /** ⭐ #104: a time that has passed is overdue, never "publishes <the past>". */
  it('⛔ a passed time says overdue, and points at the health check', () => {
    const line = postMetaLine({ ...base, status: 'scheduled', scheduledFor: at('2026-10-14') }, at('2026-10-20'));
    expect(line).toContain('was due 14 Oct 2026');
    expect(line).toContain('overdue');
    expect(line).not.toContain('publishes ');
  });

  it('⚠️ says so plainly when it has no date, rather than leaving a gap', () => {
    // Reachable today: nothing sets scheduled_for yet (Phase 5).
    const line = postMetaLine({ ...base, status: 'scheduled', scheduledFor: null });
    expect(line).toContain(NO_SCHEDULE_TEXT);
    expect(line).not.toContain('publishes ');
  });

  it('still shows published when it has been live before', () => {
    const line = postMetaLine(
      {
        ...base,
        status: 'scheduled',
        publishedAt: at('2026-01-05'),
        scheduledFor: at('2026-10-14'),
      },
      BEFORE,
    );
    expect(line).toContain('published 5 Jan 2026');
    expect(line).toContain('publishes 14 Oct 2026');
  });
});

describe('every other status', () => {
  /**
   * ⛔ THE CONTROL FOR THE WHOLE FILE. A meta line that always appended
   * "publishes …" would satisfy every assertion above. These assert the other
   * direction: the schedule text appears ONLY for scheduled posts.
   */
  it('never mentions publishing for draft, published or archived', () => {
    for (const status of ['draft', 'published', 'archived'] as const) {
      const line = postMetaLine({
        ...base,
        status,
        // ⚠️ scheduledFor deliberately SET, so this fails if the status check
        // is dropped and the field is rendered whenever it is present.
        scheduledFor: at('2026-10-14'),
        publishedAt: status === 'published' ? at('2026-01-05') : null,
      });
      expect(line, `${status} mentioned publishing`).not.toContain('publishes ');
      expect(line, `${status} showed the no-date text`).not.toContain(NO_SCHEDULE_TEXT);
    }
  });

  it('a published post shows its published date', () => {
    const line = postMetaLine({ ...base, status: 'published', publishedAt: at('2026-01-05') });
    expect(line).toContain('published 5 Jan 2026');
  });

  it('a draft shows no date beyond edited', () => {
    const line = postMetaLine(base);
    expect(line).not.toContain('published ');
    expect(line).not.toContain('publishes ');
  });
});

describe('formatAdminDate', () => {
  it('⛔ formats a real date, and distinguishes two different ones', () => {
    // A formatter returning a constant would pass any single-date assertion.
    expect(formatAdminDate(at('2026-10-14'))).toBe('14 Oct 2026');
    expect(formatAdminDate(at('2026-01-05'))).toBe('5 Jan 2026');
  });
});

/** ⭐ #320. */
describe('a post in Trash', () => {
  it('says when it will be deleted for good', () => {
    expect(postMetaLine({ ...base, trashedAt: at('2026-10-20') })).toContain('in Trash — deleted for good 19 Nov 2026');
  });

  it('the control: a post not in Trash says nothing of the kind', () => {
    expect(postMetaLine(base)).not.toContain('Trash');
  });
});
