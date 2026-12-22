import { SITE } from '@/site';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import type { Metadata } from 'next';
import { otherLocale, WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { db } from '@/db/client';
import { getFolderPage, listPublicFolders } from '@/db/queries/folders';
import { canonicalFor } from '@/seo/metadata';
import { localePath } from '@/publish/surfaces';
import { folderPath, taxonomySlug } from '@/lib/taxonomy-slug';
import { OtherLanguage } from '../OtherLanguage';
import { PostList } from '../PostList';
// ⛔ One source for the canonical origin - see the note on the post page.
import { origin as siteOrigin } from '@/auth/webauthn';

export type Params = { params: Promise<{ slug: string }> };

/** ⚠️ Decoded once, as the tag page does — `/folders/数学` arrives percent-encoded. */
function slugFrom(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function foldersMeta(locale: Locale): Metadata {
  const words = WORDS[locale].folders;
  return {
    title: `${words.title} — ${SITE.name}`,
    description: words.lede,
    alternates: { canonical: canonicalFor(siteOrigin(), locale, '/folders') },
  };
}

/**
 * ⭐ #218. Every folder a reader can open.
 *
 * ⛔ 404 when there are none, like every listing (ADR-0004 D4) — which is also why
 * this is NOT in the site nav: the nav is the same on every page, including the
 * prerendered 404, and cannot know whether this page exists. The archive links
 * here when it does.
 */
export function FoldersView({ locale }: { locale: Locale }) {
  const words = WORDS[locale];
  const folders = listPublicFolders(db(), locale);
  if (folders.length === 0) notFound();

  return (
    <main className="home">
      <header>
        <h1>{words.folders.title}</h1>
        <p className="lede">{words.folders.lede}</p>
        <OtherLanguage locale={locale} path="/folders" exists={listPublicFolders(db(), otherLocale(locale)).length > 0} />
      </header>
      <ul className="posts">
        {folders.map((folder) => (
          <li key={folder.slug}>
            <h2>
              <Link href={localePath(locale, folderPath(folder.slug))}>{folder.name}</Link>
            </h2>
            {/* ⭐ #303. ⛔ Absent, not an empty paragraph, when a folder has none. */}
            {folder.description?.trim() && <p className="summary">{folder.description}</p>}
            <p className="meta">
              {words.posts(folder.postCount)}
            </p>
          </li>
        ))}
      </ul>
    </main>
  );
}

export async function folderMeta(locale: Locale, { params }: Params): Promise<Metadata> {
  const slug = slugFrom((await params).slug);
  const page = getFolderPage(db(), slug, locale);
  if (!page) return {};
  return {
    title: `${page.folder.name} — ${SITE.name}`,
    description: page.folder.description ?? WORDS[locale].folders.inOrder(page.posts.length),
    alternates: { canonical: canonicalFor(siteOrigin(), locale, folderPath(slug)) },
  };
}

/**
 * ⭐ #218, ADR-0004 D3. A folder: the published posts in it, in MY order, numbered,
 * each opening through the folder so next and previous follow it.
 *
 * ⛔ 404 when no PUBLISHED post is in it (D4, D7), and a 308 from any other
 * spelling to the one canonical url, as the tag page does.
 */
export async function FolderView({ locale, params }: Params & { locale: Locale }) {
  const asked = slugFrom((await params).slug);
  const canonical = taxonomySlug(asked);
  if (!canonical) notFound();
  if (canonical !== asked) permanentRedirect(localePath(locale, folderPath(canonical)));

  const page = getFolderPage(db(), canonical, locale);
  if (!page) notFound();

  return (
    <main className="home">
      <header>
        <p className="kicker">{WORDS[locale].folders.kicker}</p>
        <h1>{page.folder.name}</h1>
        {page.folder.description && <p className="summary">{page.folder.description}</p>}
        <p className="lede">
          {WORDS[locale].folders.inOrder(page.posts.length)}
        </p>
        <OtherLanguage locale={locale} path={folderPath(canonical)} exists={getFolderPage(db(), canonical, otherLocale(locale)) !== null} />
      </header>
      <PostList posts={page.posts} folder={page.folder.slug} locale={locale} />
    </main>
  );
}
