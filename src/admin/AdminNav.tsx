'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { NAV_ITEMS, currentSection } from './nav';

/**
 * ⛔ This is rendered by the layout INSIDE the signed-in route group, which
 * calls requireAdmin() before anything here runs.
 *
 * ⚠️ It must never move up into `admin/layout.tsx`. That layout also wraps the
 * 404 shown to someone presenting a well-formed but invalid cookie - measured:
 * 22,260 bytes of rendered page - so a nav there would hand an unauthenticated
 * prober the names of every admin route. That cookie is exactly what guard 2
 * probes with.
 */
export function AdminNav() {
  const pathname = usePathname();
  const current = currentSection(pathname);

  return (
    <nav className="adminnav" aria-label="Admin">
      {NAV_ITEMS.map((item) => (
        <Link
          key={item.section}
          href={item.href}
          // aria-current is the accessible half of "you are here"; the styling
          // is the visual half. Neither alone says it to everybody.
          aria-current={item.section === current ? 'page' : undefined}
          className={item.section === current ? 'on' : undefined}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
