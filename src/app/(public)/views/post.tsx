import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { dateIn, otherLocale, WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { localePath } from '@/publish/surfaces';
import { OtherLanguage } from '../OtherLanguage';
import { db } from '@/db/client';
import { publicLocales } from '@/db/queries/readable';
import { getNeighbours, getPublishedPost } from '@/db/queries/posts';
import { blogPostingJsonLd, serialiseJsonLd } from '@/seo/jsonLd';
import { canonicalFor, postMetadata } from '@/seo/metadata';
import { ShareLinks } from '../ShareLinks';
import { LikeButton } from '../LikeButton';
import { shouldShowToc } from '@/render/toc';
import { ReadingProgress } from '../ReadingProgress';
import { CopyCode } from '../CopyCode';
import { relatedPosts, tagsForPost } from '@/db/queries/tags';
import { categoryForPost } from '@/db/queries/categories';
import { folderPlace, foldersForPost } from '@/db/queries/folders';
import { categoryPath, FOLDER_PARAM, folderPath, postInFolderPath, tagPath } from '@/lib/taxonomy-slug';
import { Lightbox } from '../Lightbox';
import { YouTubeFacade } from '../YouTubeFacade';
import { ViewBeacon } from '../ViewBeacon';
// ⛔ The canonical origin has ONE source, and it is the one auth already
// derives from BLOG_DOMAIN. A second copy here would be two rules that can
// disagree, and the one that is wrong would be the silent one.
import { origin as siteOrigin } from '@/auth/webauthn';

export interface PostParams {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function postMeta(locale: Locale, { params }: PostParams): Promise<Metadata> {
  const { slug } = await params;
  const post = getPublishedPost(db(), slug, locale);
  // ⚠️ A draft must not leak its title through a meta tag either.
  if (!post) return { title: WORDS[locale].notFound.tab };

  // ⭐ #118. The card made at publish, or none — never a default that says nothing.
  return postMetadata({ post, origin: siteOrigin(), locales: publicLocales(db(), post.id), imageUrl: post.ogImageUrl ?? undefined });
}

export async function PostView({ locale, params, searchParams }: PostParams & { locale: Locale }) {
  const words = WORDS[locale];
  const { slug } = await params;
  const askedFolder = (await searchParams)[FOLDER_PARAM];
  const post = getPublishedPost(db(), slug, locale);

  // ⛔ #348. And 404 in Chinese until I have read the Chinese — never the English text at a
  // Chinese url. `readable()` inside the query is what decides.
  // ⛔ 404, never 403. A 403 confirms the slug exists, which tells a stranger
  // the title of something I have not published. Guard 1's control (#39) is
  // exactly this line.
  if (!post) notFound();

  const jsonLd = blogPostingJsonLd(post, siteOrigin());
  const neighbours = getNeighbours(db(), slug, locale);
  const tags = tagsForPost(db(), post.id, locale);
  const related = relatedPosts(db(), post.id, locale);
  const category = categoryForPost(db(), post.id, locale);
  const folders = foldersForPost(db(), post.id, locale);
  /**
   * ⭐ #218, ADR-0004 D3. Read through a folder only when the url says which —
   * a post in two folders has two nexts. ⛔ A folder it is not in, or one that
   * does not exist, is ignored: `place` is null and prev/next stay chronological.
   */
  const place = typeof askedFolder === 'string' ? folderPlace(db(), askedFolder, slug, locale) : null;
  const steps = place ?? neighbours;
  const hrefFor = (target: string) => localePath(locale, place ? postInFolderPath(target, place.folder.slug) : `/posts/${target}`);

  return (
    <article className="post">
      <ReadingProgress locale={locale} />
      <CopyCode locale={locale} />
      <Lightbox locale={locale} />
      <YouTubeFacade />
      <ViewBeacon slug={post.slug} />
      {/*
        ⚠️ Part 9's Phase 2 verification: fetch a post and grep the HTML for this
        block. A nonce mistake removes it with NO error, so the acceptance test
        is the fetched page, never a local render.
      */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serialiseJsonLd(jsonLd) }}
      />
      <header>
        {place && (
          <p className="infolder">
            <Link href={localePath(locale, folderPath(place.folder.slug))}>{place.folder.name}</Link>
            {` · ${words.folders.place(place.position, place.total)}`}
          </p>
        )}
        <h1>{post.title}</h1>
        <OtherLanguage
          locale={locale}
          path={`/posts/${post.slug}`}
          exists={getPublishedPost(db(), slug, otherLocale(locale)) !== null}
        />
        <p className="meta">
          {dateIn(locale, post.publishedAt)}
          {post.publishedAt && ' · '}
          {words.minutes(post.readingSeconds)} · {words.words(post.wordCount)}
          {/* ⭐ #242. The way in to its category page. */}
          {category && (
            <>
              {words.post.inCategory}
              <Link href={localePath(locale, categoryPath(category.slug))}>{category.name}</Link>
            </>
          )}
        </p>
        {post.summary && <p className="summary">{post.summary}</p>}
        {/*
          ⭐ #217. The way in to a tag page — without these links a tag is a
          mechanism with no way in, and ADR-0004 D5 keeps tag pages out of the
          sitemap, so links are also how a crawler finds them.
        */}
        {tags.length > 0 && (
          <p className="posttags">
            {tags.map((tag) => (
              <Link key={tag.slug} href={localePath(locale, tagPath(tag.slug))} rel="tag">
                {tag.name}
              </Link>
            ))}
          </p>
        )}
        {/* ⭐ #218. The way in to a folder, from any post in it. */}
        {folders.length > 0 && (
          <p className="postfolders">
            {words.folders.of(folders.length)}
            {folders.map((folder, index) => (
              <span key={folder.slug}>
                {index > 0 && words.folders.between}
                <Link href={localePath(locale, folderPath(folder.slug))}>{folder.name}</Link>
              </span>
            ))}
          </p>
        )}
      </header>

      {/* ⛔ The threshold is a named, tested decision - see src/render/toc.ts. */}
      {shouldShowToc(post.toc) && (
        <nav className="toc" aria-label={words.post.contents}>
          <h2>{words.post.contents}</h2>
          <ul>
            {post.toc.map((entry) => (
              <li key={entry.id} data-level={entry.level}>
                <a href={`#${entry.id}`}>{entry.text}</a>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {/*
        ⭐ The html column, rendered once at publish and stored. Serving a post
        is one indexed SELECT plus this. Everything dangerous was rejected by
        src/render/publish.ts before it was ever written to the database - the
        schema throws on an unknown node, and DOMPurify runs behind it.
      */}
      <div className="prose" dangerouslySetInnerHTML={{ __html: post.html }} />

      {/*
        ⭐ #114. Ordered by published_at, so editing an old post does not move
        it in the reading order - and drafts, scheduled and archived posts are
        stepped over rather than linked, because a prev/next link to a draft is
        a 404 handed to a reader mid-article.
      */}
      {/* ⭐ #290. The count is fetched by the button, never part of this cached html. */}
      <LikeButton slug={post.slug} locale={locale} />

      {/* ⭐ #286. The canonical url — the same one the metadata names, never ?folder=. */}
      <ShareLinks url={canonicalFor(siteOrigin(), post.locale, `/posts/${post.slug}`)} title={post.title} locale={locale} />

      {/*
        ⭐ #243. Posts sharing the most tags with this one. ⛔ Absent — not an
        empty heading — when there are none: a post with no tags, or no overlap,
        gets nothing rather than three random posts.
      */}
      {related.length > 0 && (
        <section className="related" aria-labelledby="related-heading">
          <h2 id="related-heading">{words.post.related}</h2>
          <ul>
            {related.map((item) => (
              <li key={item.slug}>
                <Link href={localePath(locale, `/posts/${item.slug}`)}>{item.title}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/*
        ⭐ #218. Through a folder, prev/next follow ITS order and keep carrying it,
        so the reader goes next, next, next without falling out of the folder.
      */}
      {(steps.previous || steps.next) && (
        <nav className="prevnext" aria-label={place ? words.folders.more(place.folder.name) : words.post.more}>
          {steps.previous ? (
            <Link href={hrefFor(steps.previous.slug)} rel="prev">
              <span className="dir">{words.post.previous}</span>
              {steps.previous.title}
            </Link>
          ) : (
            <span />
          )}
          {steps.next && (
            <Link href={hrefFor(steps.next.slug)} rel="next">
              <span className="dir">{words.post.next}</span>
              {steps.next.title}
            </Link>
          )}
        </nav>
      )}

      <footer>
        <Link href={localePath(locale, '/')}>{words.post.back}</Link>
      </footer>
    </article>
  );
}
