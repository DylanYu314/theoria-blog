import { notFound } from 'next/navigation';
import { db } from '@/db/client';
import { requireAdmin, NotAuthorisedError } from '@/auth/requireAdmin';
import { getPostForEdit } from '@/db/queries/posts';
import { getRevision, listRevisions, pendingAutosave } from '@/db/queries/revisions';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import { listTagSuggestions, tagsForPost } from '@/db/queries/tags';
import { categoryForPost, listCategorySuggestions } from '@/db/queries/categories';
import { PostForm } from '@/editor/PostForm';
import { PreviewLinks } from '@/admin/PreviewLinks';
import { TranslatePanel } from '@/admin/TranslatePanel';
import { translationCost, translationState } from '@/translate/job';
import { translatorFrom } from '@/translate/translator';
import { activePreviewLinks } from '@/db/queries/preview-links';
import type { ExistingPost } from '@/editor/PostForm';

export const dynamic = 'force-dynamic';

/**
 * Opening something already written. Issue #66.
 *
 * ⛔ Any status, deliberately: a draft is exactly the thing that needs reopening,
 * and an archived post is the thing that needs restoring. The public queries
 * filter on `status = 'published'`; this one must not.
 */
export default async function EditPostPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ revision?: string | string[] }>;
}) {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof NotAuthorisedError) notFound();
    throw error;
  }

  const { id } = await params;
  const post = getPostForEdit(db(), id);
  if (!post) notFound();

  const revisionCount = listRevisions(db(), id, DEFAULT_LOCALE).length;
  /**
   * ⭐ #317. `?revision=<id>` from the history page: offered by the banner, never applied
   * unasked. A revision from before migration 0009 kept only the body, so it keeps the
   * post's current title and summary rather than blanking them.
   */
  const asked = (await searchParams).revision;
  const any = typeof asked === 'string' ? getRevision(db(), id, asked) : null;
  // ⛔ #347. The Chinese has revisions too, and one of them must never land in this editor.
  const found = any?.locale === DEFAULT_LOCALE ? any : null;
  const revision = found
    ? { at: found.createdAt, title: found.title ?? post.title, summary: found.summary ?? post.summary ?? '', doc: found.doc }
    : undefined;

  let doc: ExistingPost['doc'];
  try {
    doc = JSON.parse(post.docJson);
  } catch {
    // ⚠️ A stored document that will not parse is a bug worth seeing, not one to
    // paper over with an empty editor - that would silently offer to overwrite
    // the post with nothing.
    throw new Error(`post ${id} has a doc_json that does not parse`);
  }

  return (
    <main className="wide">
      <h1>Edit post</h1>
      <p className="lede">
        <span className={`badge ${post.status}`}>{post.status}</span> /{post.slug} ·{' '}
        {/* ⭐ #317. The way in to the history — without it, revisions are stored and unreachable. */}
        <a href={`/admin/posts/${id}/revisions`}>History ({revisionCount})</a>
        {post.status !== 'published' && (
          <>
            {' '}
            · <a href={`/admin/posts/${id}/read`}>Read it</a>
          </>
        )}
      </p>
      <PostForm
        existing={{
          ...post,
          doc,
          tags: tagsForPost(db(), id).map((tag) => tag.name),
          category: categoryForPost(db(), id)?.name ?? '',
        }}
        serverDraft={pendingAutosave(db(), id, DEFAULT_LOCALE, post.updatedAt) ?? undefined}
        revision={revision}
        tagSuggestions={listTagSuggestions(db())}
        categorySuggestions={listCategorySuggestions(db())}
      />
      {/* ⭐ #346. ⛔ ADR-0005 D3: only a published post is ever sent, so only one gets the button. */}
      {post.status === 'published' &&
        (translatorFrom() ? (
          <TranslatePanel
            postId={id}
            initial={translationState(db(), id)}
            cost={translationCost(post)}
          />
        ) : (
          <section className="previewlinks">
            <h2>Chinese</h2>
            <p className="hint">No translator is set up. It needs DEEPL_API_KEY in .env.prod.</p>
          </section>
        ))}
      {/* ⭐ #319. Below the form, so it never sits between me and the editor. */}
      {post.status !== 'private' && <PreviewLinks postId={id} initial={activePreviewLinks(db(), id)} />}
    </main>
  );
}
