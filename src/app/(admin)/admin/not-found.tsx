import { NotFoundContent } from '@/app/(public)/NotFoundContent';
import { SiteFooter } from '@/app/(public)/SiteFooter';
import { SiteNav } from '@/app/(public)/SiteNav';
import { postStylesheetHref } from '@/render/stylesheet';

/**
 * ⭐ #348, #250. A post or folder that is not there, or a session that has ended. Without
 * this file it is Next's bare page with no way back: global-not-found answers only for an
 * address no route matches.
 *
 * ⛔ The site's own menu, never the admin's: a well-formed but invalid cookie gets here too.
 */
export default function AdminNotFound() {
  return (
    <>
      <link rel="stylesheet" href={postStylesheetHref()} />
      <SiteNav />
      <NotFoundContent />
      <SiteFooter />
    </>
  );
}
