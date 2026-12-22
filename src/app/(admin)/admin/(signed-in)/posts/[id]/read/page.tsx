import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq, and } from 'drizzle-orm';
import { db } from '@/db/client';
import { posts, postTranslations } from '@/db/schema';
import { requireAdmin, NotAuthorisedError } from '@/auth/requireAdmin';
import { myPlaces } from '@/db/queries/folders';
import { paletteStylesheet } from '@/db/queries/palette';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import { postStylesheetHref } from '@/render/stylesheet';
import { PreviewFrame } from '@/editor/PublishedPreview';
import { formatAdminDateTime } from '@/admin/postMeta';

export const dynamic = 'force-dynamic';

/**
 * ⭐ #409. A post read as a page, by me: a private one has no other. Folder by folder it
 * turns to the next, so a life written a year at a time can be read in order.
 *
 * ⛔ Under /admin, so it needs my passkey, is cached nowhere and is counted nowhere. The
 * stored html is the same a reader would get, in the same frame as "View as published".
 */
export default async function ReadPostPage({ params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof NotAuthorisedError) notFound();
    throw error;
  }

  const { id } = await params;
  const post = db()
    .select({
      status: posts.status,
      opens: posts.scheduledFor,
      title: postTranslations.title,
      summary: postTranslations.summary,
      html: postTranslations.html,
      wordCount: postTranslations.wordCount,
    })
    .from(posts)
    .innerJoin(postTranslations, and(eq(postTranslations.postId, posts.id), eq(postTranslations.locale, DEFAULT_LOCALE)))
    .where(eq(posts.id, id))
    .get();
  if (!post) notFound();

  return (
    <main className="wide">
      <h1>{post.title}</h1>
      <p className="lede">
        <span className={`badge ${post.status}`}>{post.status}</span> {post.wordCount} words
        {post.status === 'private' && (post.opens ? ` · opens ${formatAdminDateTime(post.opens)}` : ' · only I can read it')} ·{' '}
        <Link href={`/admin/posts/${id}/edit`}>Edit</Link>
      </p>
      {post.summary && <p className="hint">{post.summary}</p>}
      <PreviewFrame html={post.html} styleHref={postStylesheetHref()} paletteCss={paletteStylesheet(db()).css} theme="light" />
      {myPlaces(db(), id).map((place) => (
        <nav key={place.name} className="row" aria-label={place.name}>
          {place.previous && <Link href={`/admin/posts/${place.previous.id}/read`}>← {place.previous.title}</Link>}
          <span className="hint">
            {place.name}, {place.position} of {place.total}
          </span>
          {place.next && <Link href={`/admin/posts/${place.next.id}/read`}>{place.next.title} →</Link>}
        </nav>
      ))}
    </main>
  );
}
