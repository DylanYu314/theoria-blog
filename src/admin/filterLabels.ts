import type { AdminStatusFilter } from '@/db/queries/posts';

/**
 * The words on the /admin/posts filter tabs (#99).
 *
 * ⛔ In their own module so a test can read them. They used to live inside
 * page.tsx, where nothing could: `tests/admin-list-filter.test.ts` asserts the
 * COUNTS thoroughly, including that `all` excludes archived with a real control
 * — and the tab still said "All" beside four numbers that summed to more,
 * because no assertion anywhere mentioned the WORD. The test read the number
 * and I read the label.
 */

/**
 * ⛔ Words that claim to cover everything. `all` must not use one, because the
 * `all` filter deliberately excludes archived posts — see the comment on
 * AdminStatusFilter. A tab saying "All 49" next to "Archived 3" is a claim
 * disproved by the number beside it.
 *
 * ⚠️ Not a spell-check. It is the list of words I might reach for if I forgot
 * why this was renamed, which is exactly when the test needs to fire.
 */
export const TOTALISING_WORDS = ['all', 'everything', 'every post', 'all posts'];

export const FILTER_LABELS: Record<AdminStatusFilter, string> = {
  // ⭐ "Active", not "All": the archived ones are deliberately not here.
  all: 'Active',
  draft: 'Drafts',
  published: 'Published',
  scheduled: 'Scheduled',
  private: 'Private',
  archived: 'Archived',
  // ⭐ #320. Says what happens to what is in it.
  trash: 'Trash (30 days)',
};
