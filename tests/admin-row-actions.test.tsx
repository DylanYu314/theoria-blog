import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ACTION_SLOTS } from '../src/admin/PostRowActions';
import type { PostStatus } from '../src/db/queries/publish';

/**
 * ⭐ Issue #84. Measured on the 52-post list, two rows directly above one
 * another:
 *
 *   PUBLISHED  Edit 224-251  View 260-294  Unpublish 303-373  Archive 383-436
 *   DRAFT      Edit 224-251  Archive 260-313
 *
 * ⛔ The second slot started at x=260 in BOTH. Harmless on one row (View),
 * destructive on the next (Archive).
 *
 * ⚠️ These assertions are on RENDERED markup and on POSITION. "The component
 * renders five children" is not "the fifth one is in the same place on every
 * row", and element counting is blind to exactly the defect being fixed.
 */

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return {
    default: ({ href, children, ...rest }: Record<string, unknown> & { href: string }) =>
      createElement('a', { href, ...rest }, children as never),
  };
});

const { PostRowActions } = await import('../src/admin/PostRowActions');

const ALL_STATUSES: PostStatus[] = ['draft', 'scheduled', 'private', 'published', 'archived'];

const render = (status: PostStatus, trashed = false) =>
  renderToStaticMarkup(<PostRowActions id="01ABCDEF" slug="a-post" status={status} trashed={trashed} />);

/** The slot names in the order they appear in the markup. */
const slotOrder = (html: string) =>
  [...html.matchAll(/data-slot="([^"]+)"/g)].map((m) => m[1]!);

/** The visible text of one named slot. */
const slotText = (html: string, slot: string) => {
  const re = new RegExp(`data-slot="${slot}"[^>]*>(.*?)</span>`, 's');
  const inner = re.exec(html)?.[1] ?? '';
  return inner.replace(/<[^>]*>/g, '').trim();
};

describe('the control', () => {
  /**
   * ⛔ EVERY assertion below is trivially true of a component that renders
   * nothing. This one fails first if that happens.
   */
  it('renders all five slots, for every status', () => {
    expect(ACTION_SLOTS.length).toBe(5);
    for (const status of ALL_STATUSES) {
      expect(slotOrder(render(status)), `${status} did not render five slots`).toEqual([
        ...ACTION_SLOTS,
      ]);
    }
  });
});

describe('the slots are in the same order on every row', () => {
  it('⭐ draft, scheduled, published and archived all agree', () => {
    const orders = ALL_STATUSES.map((s) => slotOrder(render(s)).join(','));
    expect(new Set(orders).size, `slot orders differ: ${orders.join(' | ')}`).toBe(1);
  });

  /**
   * ⛔ #144 puts a second destructive action on the row, and the two are not the
   * same kind: Archive is recoverable, Delete is not. So the irreversible one is
   * furthest from Edit, on every row, whatever the status.
   */
  it('⛔ delete is always last, and archive always second-to-last', () => {
    for (const status of ALL_STATUSES) {
      const order = slotOrder(render(status));
      expect(order[order.length - 1], `${status} does not end with delete`).toBe('delete');
      expect(order[order.length - 2], `${status} has the wrong penultimate slot`).toBe(
        'destructive',
      );
    }
  });
});

describe('what each slot may contain', () => {
  it('⛔ the destructive slot holds Archive or nothing - never a safe action', () => {
    // This is the defect: Archive appearing in a slot a safe action uses.
    for (const status of ALL_STATUSES) {
      const text = slotText(render(status), 'destructive');
      expect(['Archive', '—'], `${status} destructive slot held "${text}"`).toContain(text);
    }
  });

  it('⛔ no safe slot ever holds Archive', () => {
    for (const status of ALL_STATUSES) {
      const html = render(status);
      for (const slot of ['edit', 'view', 'state'] as const) {
        expect(slotText(html, slot), `${status}: Archive appeared in the ${slot} slot`).not.toBe(
          'Archive',
        );
      }
    }
  });

  /** ⚠️ Worse than Archive appearing in a safe slot, and the same defect. */
  it('⛔ no safe slot ever holds Delete', () => {
    for (const status of ALL_STATUSES) {
      const html = render(status);
      for (const slot of ['edit', 'view', 'state'] as const) {
        expect(slotText(html, slot), `${status}: Delete appeared in the ${slot} slot`).not.toBe(
          'Delete',
        );
      }
    }
  });

  /**
   * ⭐ #144. Delete is offered on EVERY status, including published - that was
   * the decision. Requiring archive-first would be a different one, and a
   * quieter way of not building what was asked for.
   */
  /** ⭐ #320. Outside Trash, deleting is moving to Trash — whatever the status. */
  it('Move to Trash is offered whatever the status', () => {
    for (const status of ALL_STATUSES) {
      expect(slotText(render(status), 'delete'), `no trash on ${status}`).toBe('Move to Trash');
    }
  });

  /**
   * ⛔ #320. The permanent delete exists ONLY inside Trash, and there it is the only way
   * out besides Restore — no Unpublish, no Archive on something already binned.
   */
  it('⛔ in Trash: Restore and Delete permanently, and nothing else', () => {
    const html = render('draft', true);
    expect(slotText(html, 'state')).toBe('Restore as draft');
    expect(slotText(html, 'destructive')).toBe('—');
    expect(slotText(html, 'delete')).toBe('Delete permanently');
    // the control: outside Trash the permanent button is not on the row at all
    expect(render('draft')).not.toContain('Delete permanently');
  });

  /**
   * ⛔ And it does not fire from one click. The confirmation is not in the
   * markup until asked for, so the row cannot show the irreversible button by
   * default - which is the only thing standing between a mis-click and a post.
   */
  it('the irreversible button is not on the row until I ask for it', () => {
    for (const status of ALL_STATUSES) {
      const html = render(status);
      expect(html, `${status} rendered the confirm button unprompted`).not.toContain(
        'Yes, delete permanently',
      );
      expect(html).not.toContain('confirm-delete');
    }
  });

  it('Edit is always available', () => {
    for (const status of ALL_STATUSES) {
      expect(slotText(render(status), 'edit')).toBe('Edit');
    }
  });

  it('View only for published, Unpublish only for published', () => {
    for (const status of ALL_STATUSES) {
      const html = render(status);
      const expected = status === 'published';
      expect(slotText(html, 'view') === 'View', `view slot wrong for ${status}`).toBe(expected);
      expect(
        slotText(html, 'state') === 'Unpublish',
        `state slot wrong for ${status}`,
      ).toBe(expected);
    }
  });

  it('archived offers Restore in the state slot, and no Archive', () => {
    const html = render('archived');
    expect(slotText(html, 'state')).toBe('Restore as draft');
    expect(slotText(html, 'destructive')).toBe('—');
    // ⚠️ But it can still be binned: an archived post is the likeliest thing to want
    // gone — through Trash since #320, like everything else.
    expect(slotText(html, 'delete')).toBe('Move to Trash');
  });

  it('⛔ an empty slot is not focusable or clickable', () => {
    // A placeholder that takes a tab stop, or looks like a link, is its own trap.
    const html = render('draft');
    const empties = [...html.matchAll(/<span class="slot-empty"[^>]*>/g)].map((m) => m[0]);
    expect(empties.length, 'no placeholder rendered at all').toBeGreaterThan(0);
    for (const tag of empties) {
      expect(tag).toContain('aria-hidden="true"');
      expect(tag).not.toContain('tabindex');
      expect(tag).not.toContain('onclick');
      expect(tag).not.toContain('href');
    }
  });
});
