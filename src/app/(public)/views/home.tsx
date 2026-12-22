import { SITE_NAME_SET } from '@/site';
import Link from 'next/link';
import { dateIn, LOCALES, otherLocale, WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { localePath } from '@/publish/surfaces';
import { OtherLanguage } from '../OtherLanguage';
import { noneInTranslation } from './none';
import { db } from '@/db/client';
import { hasPosts, listPublishedPosts } from '@/db/queries/posts';
import { HOME_LIMIT } from '@/lib/archive';
import type { Metadata } from 'next';
import { personJsonLd, serialiseJsonLd } from '@/seo/jsonLd';
import { homeMetadata } from '@/seo/metadata';
// ⛔ One source for the canonical origin - see the note on the post page.
import { origin as siteOrigin } from '@/auth/webauthn';

export function homeMeta(locale: Locale): Metadata {
  return homeMetadata(siteOrigin(), locale, LOCALES.filter((one) => hasPosts(db(), one)));
}

export function HomeView({ locale }: { locale: Locale }) {
  const words = WORDS[locale];
  const all = listPublishedPosts(db(), locale);
  if (all.length === 0) noneInTranslation(locale);
  // ⭐ #244. The newest, pinned first as before — and the archive for the rest.
  const posts = all.slice(0, HOME_LIMIT);

  return (
    <main className="home">
      {/* ⭐ Person, not Blog: Part 5 is about being found when someone googles
          my name, and the Person entity is the thing that answers that. */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serialiseJsonLd(personJsonLd(siteOrigin())) }}
      />
      <header>
        <h1>{SITE_NAME_SET}</h1>
        <p className="lede">{words.tagline}</p>
        <OtherLanguage locale={locale} path="/" exists={hasPosts(db(), otherLocale(locale))} />
      </header>

      {posts.length === 0 ? (
        <p className="empty">{words.empty}</p>
      ) : (
        <ul className="posts">
          {posts.map((post) => (
            <li key={post.slug}>
              <h2>
                <Link href={localePath(locale, `/posts/${post.slug}`)}>{post.title}</Link>
              </h2>
              <p className="meta">
                {dateIn(locale, post.publishedAt)}
                {post.publishedAt && ' · '}
                {words.minutes(post.readingSeconds)}
              </p>
              {post.summary && <p className="summary">{post.summary}</p>}
            </li>
          ))}
        </ul>
      )}

      {all.length > HOME_LIMIT && (
        <p className="more">
          <Link href={localePath(locale, '/archive')}>{words.allPosts(all.length)}</Link>
        </p>
      )}
    </main>
  );
}
