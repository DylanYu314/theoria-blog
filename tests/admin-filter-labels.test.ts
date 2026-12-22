import { describe, expect, it } from 'vitest';
import { FILTER_LABELS, TOTALISING_WORDS } from '../src/admin/filterLabels';
import { ADMIN_STATUS_FILTERS } from '../src/db/queries/posts';

/**
 * ⭐ Issue #99. The tab said "All 49" while Drafts 12 + Published 33 +
 * Scheduled 4 + Archived 3 = 52 sat beside it. The behaviour was right and well
 * tested — `all` excludes archived on purpose, with a control — but every
 * assertion read the COUNT and none read the WORD, so the label could say
 * anything and stay green.
 */

describe('the /admin/posts filter labels', () => {
  it('⛔ THE RULE — the "all" tab does not claim to show everything', () => {
    const label = FILTER_LABELS.all.toLowerCase();
    // ⭐ The control that makes this meaningful: the list of words is non-empty
    // and contains the word that was actually wrong. Otherwise "the label is
    // not in the list" passes against an empty list.
    expect(TOTALISING_WORDS).toContain('all');
    expect(TOTALISING_WORDS.length).toBeGreaterThan(1);

    expect(
      TOTALISING_WORDS,
      `"${FILTER_LABELS.all}" claims to show every post, but the all filter excludes archived`,
    ).not.toContain(label);
  });

  it('⛔ every filter has a label, and no filter has an empty one', () => {
    // A missing label renders as blank, which is a tab nobody can click on
    // purpose. The control: there are filters to check.
    expect(ADMIN_STATUS_FILTERS.length).toBeGreaterThanOrEqual(5);
    for (const filter of ADMIN_STATUS_FILTERS) {
      expect(FILTER_LABELS[filter], `${filter} has no label`).toBeTruthy();
      expect(FILTER_LABELS[filter].trim()).not.toBe('');
    }
  });

  it('⚠️ the labels are distinct, or two tabs read the same', () => {
    const labels = Object.values(FILTER_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('archived keeps its own label, since it is the thing "all" leaves out', () => {
    expect(FILTER_LABELS.archived).toBe('Archived');
  });
});
