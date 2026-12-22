import type { Viewport } from 'next';
import type { ReactNode } from 'react';
import { ADMIN_CSS } from '@/admin/css';

export const metadata = { title: 'Admin', robots: { index: false, follow: false } };

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

/** ⭐ #348. A root layout of its own, like each language of the site. */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="admin">
          <style>{ADMIN_CSS}</style>
          {children}
        </div>
      </body>
    </html>
  );
}
