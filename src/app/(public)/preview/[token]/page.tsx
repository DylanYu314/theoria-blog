import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { db } from '@/db/client';
import { parseToc } from '@/db/queries/posts';
import { resolvePreview } from '@/db/queries/preview-links';
import { shouldShowToc } from '@/render/toc';
import { CopyCode } from '../../CopyCode';
import { Lightbox } from '../../Lightbox';
import { YouTubeFacade } from '../../YouTubeFacade';

/**
 * ⭐ #319. A post read through a secret link — a draft, usually.
 *
 * ⛔ What this page leaves OUT is the point:
 * - no ViewBeacon: a preview is not a reading, and must never reach the view counts
 * - no LikeButton, no share links, no JSON-LD: nothing that invites spreading it
 * - `noindex` and `no-referrer`, so the url neither enters an index nor leaks to a site
 *   it links to
 *
 * ⛔ And it is not cached anywhere: force-dynamic, and outside the proxy's matcher, so it
 * never gets the public pages' `s-maxage` — a cached preview would outlive its revocation.
 *
 * Every refusal — wrong, revoked or expired token, deleted post — is the same notFound().
 */
export const dynamic = 'force-dynamic';

interface Params {
  params: Promise<{ token: string }>;
}

export const metadata: Metadata = {
  title: 'Preview',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function PreviewPage({ params }: Params) {
  const { token } = await params;
  const post = resolvePreview(db(), token);
  if (!post) notFound();

  const toc = parseToc(post.tocJson);
  const minutes = Math.max(1, Math.round(post.readingSeconds / 60));

  return (
    <article className="post">
      <CopyCode />
      <Lightbox />
      <YouTubeFacade />
      <p className="preview-banner" role="note">
        {post.status === 'published'
          ? 'Preview link — this post is now published.'
          : 'Preview — not published. Please do not share this link.'}
      </p>
      <header>
        <h1>{post.title}</h1>
        <p className="meta">
          {minutes} min read · {post.wordCount} words
        </p>
        {post.summary && <p className="summary">{post.summary}</p>}
      </header>
      {shouldShowToc(toc) && (
        <nav className="toc" aria-label="Contents">
          <h2>Contents</h2>
          <ul>
            {toc.map((entry) => (
              <li key={entry.id} data-level={entry.level}>
                <a href={`#${entry.id}`}>{entry.text}</a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {/* The same stored html a reader gets — sanitised at save, as every post's is. */}
      <div className="prose" dangerouslySetInnerHTML={{ __html: post.html }} />
    </article>
  );
}
