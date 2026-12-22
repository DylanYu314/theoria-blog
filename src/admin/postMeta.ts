import type { AdminPostListItem } from '@/db/queries/posts';
import { TRASH_DAYS } from '@/db/queries/trash';

/**
 * The line under a post's title in /admin/posts, as a pure function.
 *
 * ⭐ A function rather than JSX in the page so the result can be asserted
 * directly. "The component renders post.scheduledFor" is not "a scheduled post
 * says when it publishes".
 */

/** ⚠️ Local time, deliberately: these dates are read by me, in my timezone. */
export function formatAdminDate(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** What a `scheduled` post with no date says. Named so the test cannot drift. */
export const NO_SCHEDULE_TEXT = 'no publish date set';

/** ⭐ #318. A schedule is to the minute, so it shows the time too. */
export function formatAdminDateTime(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * ⭐ #104, answered by #318. A scheduled time that has PASSED means the job has not
 * published it yet: normally for under two minutes, longer only if publishing is failing
 * — which /api/health's `jobs` then reports. So the line says it is overdue, not that it
 * "publishes" in the past.
 */
export function postMetaLine(post: AdminPostListItem, now: number = Math.floor(Date.now() / 1000)): string {
  const parts = [
    `/${post.slug}`,
    `${post.wordCount} words`,
    `edited ${formatAdminDate(post.updatedAt)}`,
  ];

  if (post.publishedAt) parts.push(`published ${formatAdminDate(post.publishedAt)}`);

  /**
   * ⛔ Issue #83: a scheduled post showed only "edited", which made it a draft
   * with a different coloured badge.
   *
   * ⚠️ Reported even when null. Since #318 the form always sends a time, but rows
   * from before it (and the seed's) can still be scheduled with none, and an empty
   * gap would read as "no opinion" rather than "missing".
   */
  if (post.status === 'scheduled') {
    parts.push(
      post.scheduledFor === null
        ? NO_SCHEDULE_TEXT
        : post.scheduledFor > now
          ? `publishes ${formatAdminDateTime(post.scheduledFor)}`
          : `was due ${formatAdminDateTime(post.scheduledFor)} — overdue, see /api/health`,
    );
  }

  // ⭐ #409. Whether it ever opens is the one thing I would forget in ten years.
  if (post.status === 'private') {
    parts.push(
      post.scheduledFor === null
        ? 'only I can read it'
        : post.scheduledFor > now
          ? `only I can read it until ${formatAdminDateTime(post.scheduledFor)}`
          : `was to open ${formatAdminDateTime(post.scheduledFor)} — overdue, see /api/health`,
    );
  }

  // ⭐ #320. In Trash, the row says the one date that matters: when it goes for good.
  if (post.trashedAt !== null) parts.push(`in Trash — deleted for good ${formatAdminDate(post.trashedAt + TRASH_DAYS * 86_400)}`);

  return parts.join(' · ');
}

/** ⭐ #347. How its Chinese stands, in a few words. */
export function chineseLine({ state, behind }: { state: 'waiting' | 'live'; behind: number }): string {
  const words = state === 'live' ? 'Chinese live' : 'Chinese waiting for me to read it';
  return behind > 0 ? `${words}, ${behind} ${behind === 1 ? 'revision' : 'revisions'} behind` : words;
}
