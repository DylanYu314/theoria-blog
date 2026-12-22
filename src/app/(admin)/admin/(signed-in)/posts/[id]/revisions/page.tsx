import { notFound } from 'next/navigation';
import { db } from '@/db/client';
import { requireAdmin, NotAuthorisedError } from '@/auth/requireAdmin';
import { getPostForEdit } from '@/db/queries/posts';
import { docText, getRevision, listRevisions } from '@/db/queries/revisions';
import { DEFAULT_LOCALE } from '@/publish/surfaces';
import { TARGET_LOCALE } from '@/translate/translator';
import { DiffView } from '@/admin/DiffView';

export const dynamic = 'force-dynamic';

const KIND_LABEL = { save: 'saved', publish: 'published', autosave: 'autosaved' } as const;
const when = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });

/**
 * ⭐ #317. A post's history: every revision, what changed since each one, and the way back.
 *
 * ⛔ Restoring never happens here. "Restore" opens the editor with the revision offered by
 * the same banner as unsaved work, so going back is a normal save — itself a revision —
 * and a mis-click costs nothing.
 *
 * ⚠️ Times are UTC on this page: it renders on the server, which has no idea of my zone,
 * and a time that silently shifts by an hour is worse than one that says which it is.
 */
export default async function RevisionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ compare?: string | string[]; lang?: string | string[] }>;
}) {
  try {
    await requireAdmin();
  } catch (error) {
    if (error instanceof NotAuthorisedError) notFound();
    throw error;
  }

  const { id } = await params;
  const asks = await searchParams;
  // ⭐ #347. The Chinese has a history of its own: replacing one I had read is not the end of it.
  const locale = asks.lang === TARGET_LOCALE ? TARGET_LOCALE : DEFAULT_LOCALE;
  const chinese = locale !== DEFAULT_LOCALE;
  const post = getPostForEdit(db(), id, locale);
  if (!post) notFound();

  const revisions = listRevisions(db(), id, locale);
  const found = typeof asks.compare === 'string' ? getRevision(db(), id, asks.compare) : null;
  const compared = found?.locale === locale ? found : null;
  const home = `/admin/posts/${id}/${chinese ? 'translation' : 'edit'}`;

  let currentText = '';
  try {
    currentText = docText(JSON.parse(post.docJson));
  } catch {
    // a stored document that will not parse shows as empty here; the edit page reports it
  }

  return (
    <main className="wide revisions">
      <h1>{chinese ? 'History of the Chinese' : 'History'}</h1>
      <p className="lede">
        <a href={home}>← {post.title}</a> · {revisions.length}{' '}
        {revisions.length === 1 ? 'revision' : 'revisions'} · times in UTC
      </p>
      <p className="hint">
        Every save and every autosave is kept for 90 days; after that, the last of each day.
      </p>

      {compared && (
        <section className="compare" aria-labelledby="compare-heading">
          <h2 id="compare-heading">
            {KIND_LABEL[compared.kind]} {when(compared.createdAt)} → now
          </h2>
          {compared.title !== null && compared.title !== post.title && (
            <p>
              Title: <del>{compared.title}</del> <ins>{post.title}</ins>
            </p>
          )}
          <DiffView before={docText(compared.doc)} after={currentText} />
          <p>
            <a href={`${home}?revision=${compared.id}`}>
              Restore this revision in the editor…
            </a>
          </p>
        </section>
      )}

      <table className="revlist">
        <thead>
          <tr>
            <th scope="col">When (UTC)</th>
            <th scope="col">How</th>
            <th scope="col">Title</th>
            <th scope="col">Words</th>
            <th scope="col"><span className="visually-hidden">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {revisions.map((r) => (
            <tr key={r.id} aria-current={compared?.id === r.id ? 'true' : undefined}>
              <td>{when(r.createdAt)}</td>
              <td>{KIND_LABEL[r.kind]}</td>
              <td>{r.title ?? <span className="hint">(not recorded)</span>}</td>
              <td>{r.words}</td>
              <td>
                <a href={`/admin/posts/${id}/revisions?${chinese ? 'lang=zh&' : ''}compare=${r.id}`}>Compare with now</a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
