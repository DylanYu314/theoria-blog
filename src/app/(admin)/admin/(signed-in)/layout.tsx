import { notFound } from 'next/navigation';
import { requireAdmin, NotAuthorisedError } from '@/auth/requireAdmin';
import { AdminNav } from '@/admin/AdminNav';

/**
 * ⭐ THE SIGNED-IN SHELL. Everything in this route group gets the nav, and gets
 * it only after requireAdmin() has succeeded.
 *
 * ⛔ Why a route group rather than the nav in `admin/layout.tsx`: that layout
 * also wraps the 404 rendered for a well-formed but INVALID cookie - 22,260
 * bytes of real page, measured - so a nav there would list every admin route to
 * someone with no session. That cookie is precisely guard 2's probe.
 *
 * ⚠️ The pages inside still call requireAdmin() themselves and must keep doing
 * so. Guard 2's static half requires it per file, and a layout is the wrong
 * place to put the only check: Next may render a page without re-running a
 * parent layout on a client-side navigation.
 *
 * `(signed-in)` is organisational - route groups are not part of the URL, and
 * guard 2's routePathFor() already strips them.
 */
export default async function SignedInLayout({ children }: { children: React.ReactNode }) {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof NotAuthorisedError) notFound();
    throw error;
  }

  return (
    <>
      <AdminNav />
      {children}
    </>
  );
}
