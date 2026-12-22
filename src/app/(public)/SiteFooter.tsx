import Link from 'next/link';
import { WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';

/**
 * ⭐ #241. The way in to /privacy, on every public page — the layout's and both
 * 404s. A policy nothing links to is a mechanism with no way in, and guard 3
 * checks every page it scans carries this link.
 */
export function SiteFooter({ locale = 'en' }: { locale?: Locale }) {
  return (
    <footer className="sitefooter">
      <Link href="/privacy" hrefLang="en">{WORDS[locale].privacy}</Link>
    </footer>
  );
}
