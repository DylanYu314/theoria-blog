import { WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { ShareActions } from './ShareActions';

/**
 * ⭐ #286. Sharing a post, with nothing loaded from anyone else.
 *
 * ⛔ PLAIN LINKS. No widget script, no iframe, no share count fetched from a
 * provider — each of those is a third-party request in a reader's browser, which
 * guard 3 fails the build over and the privacy page says never happens. A link is
 * only followed if the reader clicks it.
 *
 * The url is always the canonical one — never `?folder=`, which is a way of reading
 * the post, not its address.
 */

export interface ShareTarget {
  label: string;
  href: string;
}

export function shareTargets(url: string, title: string, email = 'Email'): ShareTarget[] {
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(title);
  return [
    { label: email, href: `mailto:?subject=${t}&body=${u}` },
    { label: 'Bluesky', href: `https://bsky.app/intent/compose?text=${encodeURIComponent(`${title} ${url}`)}` },
    { label: 'LinkedIn', href: `https://www.linkedin.com/sharing/share-offsite/?url=${u}` },
    { label: 'X', href: `https://x.com/intent/post?text=${t}&url=${u}` },
  ];
}

export function ShareLinks({ url, title, locale = 'en' }: { url: string; title: string; locale?: Locale }) {
  const words = WORDS[locale].share;
  return (
    <nav className="share" aria-label={words.nav}>
      <span className="share-label">{words.label}</span>
      {shareTargets(url, title, words.email).map((target) => (
        <a
          key={target.label}
          href={target.href}
          {...(target.href.startsWith('mailto:') ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
        >
          {target.label}
        </a>
      ))}
      <ShareActions url={url} title={title} locale={locale} />
    </nav>
  );
}
