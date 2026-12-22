import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { HTML_LANG, WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { SITE_NAME } from '@/seo/jsonLd';
import { SiteFooter } from './SiteFooter';
import { SiteNav } from './SiteNav';
import { postStylesheetHref } from '@/render/stylesheet';
import { db } from '@/db/client';
import { paletteStylesheet } from '@/db/queries/palette';

/**
 * ⭐ #348. Each language has its own root layout, because `<html lang>` is the page's language
 * and only a root layout can say it. This is what they share.
 */
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export const siteMetadata = (locale: Locale): Metadata => ({ title: SITE_NAME, description: WORDS[locale].tagline });

/**
 * ⭐ The stylesheet is LINKED by url, not imported.
 *
 * Phase 7's public CSP is `style-src 'self'`, and that blocks an inline <style>
 * element exactly as it blocks a style= attribute. A <link> to a file is what
 * 'self' allows - and it is the other half of why publish.ts converts Shiki's
 * inline styles into the classes that file colours.
 *
 * ⛔ It used to be `import './public.css'`, which Next bundles under a
 * content-hashed name available only to routes in this group. That made the
 * editor's "View as published" preview impossible to style correctly, because
 * nothing outside this layout could name the file (#141). One url, two
 * consumers, one file on disk.
 *
 * ⚠️ Not imported into the admin pages instead: Next's own docs warn that global
 * css is not removed when navigating between routes, and this file styles bare
 * `body`, `h1` and `a`, which the admin UI also uses. It would restyle the
 * editor. The preview gets an iframe for that reason.
 */
export function SitePage({ locale, children }: { locale: Locale; children: ReactNode }) {
  /**
   * ⭐ #149. TWO stylesheets: the one I wrote, and the one publishing generates.
   *
   * ⛔ The generated one's url carries a hash of its own bytes, which is why it
   * is read here rather than guessed — and why the read is a query rather than
   * an env var. A version that did not change when the palette did would leave
   * readers holding an immutable file for a year, missing exactly the colour
   * that was just added.
   */
  const palette = paletteStylesheet(db());

  return (
    <html lang={HTML_LANG[locale]}>
      <body>
        <link rel="stylesheet" href={postStylesheetHref()} />
        <link rel="stylesheet" href={palette.href} />
        <SiteNav locale={locale} />
        {children}
        <SiteFooter locale={locale} />
      </body>
    </html>
  );
}
