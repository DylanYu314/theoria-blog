/**
 * The admin navigation, and which section a URL belongs to.
 *
 * ⭐ Kept as data and a pure function so "which tab is current" can be tested
 * without rendering anything. The rendering is asserted separately - one of
 * those passing is not the other passing.
 */

export interface NavItem {
  href: string;
  label: string;
  /** The stable key the current-section logic returns. */
  section: string;
}

export const NAV_ITEMS: NavItem[] = [
  { href: '/admin/posts', label: 'Posts', section: 'posts' },
  { href: '/admin/posts/new', label: 'Write', section: 'write' },
  { href: '/admin/folders', label: 'Folders', section: 'folders' },
  { href: '/admin/stats', label: 'Stats', section: 'stats' },
  { href: '/admin/analytics', label: 'Analytics', section: 'analytics' },
  { href: '/admin/security', label: 'Security', section: 'security' },
];

/**
 * ⚠️ ORDER MATTERS, and this is the whole reason it is a function rather than a
 * `startsWith` in the component: `/admin/posts/new` also starts with
 * `/admin/posts`, so a naive prefix match lights up **two** tabs. Write is
 * therefore matched first and exactly.
 *
 * Editing a post counts as Posts - I got there from the list, and that is where
 * "back" should feel like it goes.
 */
export function currentSection(pathname: string): string | null {
  // Tolerate a trailing slash without letting it change the answer.
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;

  if (path === '/admin/posts/new') return 'write';
  if (path === '/admin/posts' || /^\/admin\/posts\/[^/]+\/(edit|read)$/.test(path)) return 'posts';
  if (path === '/admin/folders' || /^\/admin\/folders\/[^/]+$/.test(path)) return 'folders';
  if (path === '/admin/stats') return 'stats';
  if (path === '/admin/analytics') return 'analytics';
  if (path === '/admin/security') return 'security';

  // ⛔ /admin itself is deliberately null. Marking a tab current on a page that
  // is not that tab is worse than marking none.
  return null;
}
