import type { Metadata, Viewport } from 'next';
import { WORDS } from '@/i18n/words';
import { SITE_NAME } from '@/seo/jsonLd';
import { SiteFooter } from './(public)/SiteFooter';
import { SiteNav } from './(public)/SiteNav';
import { NotFoundContent } from './(public)/NotFoundContent';
import { postStylesheetHref } from '@/render/stylesheet';

/**
 * ⭐ #348. `global-not-found`, because with a root layout for each language no single one is
 * left to draw this in — so it is a whole document.
 *
 * ⛔ #250. For a url that matches NO route, which never reaches the `(public)`
 * layout — so this draws the nav and links the stylesheet itself.
 *
 * ⚠️ `post.css` only, not the generated `palette.css`. A 404 carries no author
 * colours, and reading the palette's hash needs the database — which would make
 * this render per request. Measured: rendered per request, Next embeds the
 * url's path segments in the page, so `/nonsense` and `/zzz/other` stop being the
 * same bytes and a logged-out /admin path (#139) becomes distinguishable again.
 * Prerendered, every missing url gets one identical page.
 */
export const metadata: Metadata = { title: SITE_NAME, description: WORDS.en.tagline };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function GlobalNotFound() {
  return (
    <html lang="en">
      <body>
        <link rel="stylesheet" href={postStylesheetHref()} />
        <SiteNav />
        <NotFoundContent />
        <SiteFooter />
      </body>
    </html>
  );
}
