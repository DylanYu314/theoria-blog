import { notFound } from 'next/navigation';
import { db } from '@/db/client';
import { requireAdmin, NotAuthorisedError } from '@/auth/requireAdmin';
import { namesForPost } from '@/db/queries/names';
import { getRevision } from '@/db/queries/revisions';
import { sourceOf, translationOf, translationProgress } from '@/db/queries/translations';
import { TranslationReview } from '@/admin/TranslationReview';
import { changedBlocks } from '@/translate/blocks';
import type { JsonNode } from '@/translate/tagged';
import { TARGET_LOCALE } from '@/translate/translator';

export const dynamic = 'force-dynamic';

/** ⭐ #347. The Chinese beside the English it says the same as. */
export default async function TranslationPage({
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
  const english = sourceOf(db(), id);
  if (!english) notFound();
  const chinese = translationOf(db(), id, TARGET_LOCALE);

  if (!chinese) {
    return (
      <main className="wide">
        <h1>Chinese</h1>
        <p>
          “{english.title}” has no Chinese version yet. <a href={`/admin/posts/${id}/edit#translate-heading`}>Translate it</a>.
        </p>
      </main>
    );
  }

  const doc = JSON.parse(english.docJson) as JsonNode;
  const behind = translationProgress(db(), TARGET_LOCALE, id).get(id)?.behind ?? 0;
  const made = behind > 0 && chinese.sourceRevisionId ? getRevision(db(), id, chinese.sourceRevisionId) : null;
  const asked = (await searchParams).revision;
  const old = typeof asked === 'string' ? getRevision(db(), id, asked) : null;

  return (
    <main className="review">
      <TranslationReview
        postId={id}
        published={english.status === 'published'}
        english={{ title: english.title, summary: english.summary ?? '', doc, revisionId: english.revisionId }}
        behind={behind}
        since={made && { ...changedBlocks(made.doc as JsonNode, doc), title: made.title !== null && made.title !== english.title }}
        chinese={{
          title: chinese.title,
          summary: chinese.summary,
          doc: JSON.parse(chinese.docJson) as JsonNode,
          status: chinese.status,
          mine: chinese.myPart !== null,
          version: chinese.version,
          problems: chinese.problems,
          updatedAt: chinese.updatedAt,
        }}
        names={namesForPost(db(), id, TARGET_LOCALE)}
        revision={old?.locale === TARGET_LOCALE ? { at: old.createdAt, title: old.title ?? chinese.title, summary: old.summary ?? '', doc: old.doc } : undefined}
      />
    </main>
  );
}
