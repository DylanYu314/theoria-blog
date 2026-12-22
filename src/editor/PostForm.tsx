'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import { MarkdownTools } from './MarkdownTools';
import type { JSONContent } from '@tiptap/react';
import { PostEditor } from './Editor';
import { EditorGuide } from './EditorGuide';
import { PublishedPreview } from './PublishedPreview';
import { CategoryChips, TagChips } from './TaxonomyChips';
import { findUnsupported } from './unsupported';
import { parseCategory, parseTags, splitTagInput } from '@/lib/taxonomy-slug';
import type { TagRef } from '@/lib/taxonomy-slug';
import { autosaveAction, discardAutosavesAction, publishAction } from '@/app/(admin)/admin/(signed-in)/posts/actions';
import { browserStorage, clearDraft, draftKey, readDraft, sameContent, writeDraft } from './localDraft';
import type { DraftFields, LocalDraft, WriteResult } from './localDraft';
import type { AutosaveActionResult, PublishActionResult } from '@/app/(admin)/admin/(signed-in)/posts/actions';
import type { PendingAutosave } from '@/db/queries/revisions';

/** Lower-case words joined by dashes, matching the server's own rule. */
function suggestSlug(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 80);
}

const EMPTY: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };

/** ⭐ #302. How long typing has to pause before the local copy is written. */
export const LOCAL_COPY_DELAY_MS = 800;
/** ⭐ #302 part 2. And before the server autosave — §2.2's "~10 s of inactivity". */
export const SERVER_AUTOSAVE_DELAY_MS = 10_000;

/** Unsaved work found when the form opened: in this browser, or autosaved on the server. */
type Recovered =
  | { source: 'browser'; at: number; copy: LocalDraft }
  | { source: 'server'; at: number; copy: PendingAutosave }
  /** ⭐ #317. A revision I chose from the history page — offered, never applied unasked. */
  | { source: 'revision'; at: number; copy: PendingAutosave };

const sameBody = (a: { title: string; summary: string; doc: JSONContent }, b: { title: string; summary: string; doc: JSONContent }) =>
  a.title === b.title && a.summary === b.summary && JSON.stringify(a.doc) === JSON.stringify(b.doc);

const never = () => () => undefined;

/** Every text node, flattened. Cheap, and runs on every keystroke. */
function plainTextOf(node: JSONContent): string {
  if (typeof node.text === 'string') return node.text;
  return (node.content ?? []).map(plainTextOf).join(' ');
}

export interface ExistingPost {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  status: 'draft' | 'published' | 'archived' | 'scheduled' | 'private';
  /** ⭐ #212. Reopening a pinned post must show it pinned. */
  pinned: boolean;
  /** ⭐ #217. Its tags' names, as shown. */
  tags: string[];
  /** ⭐ #242. Its category's name, or '' for none. */
  category: string;
  doc: JSONContent;
  /** ⭐ #302. Unix SECONDS of the last save, so a recovered copy can say it is older. */
  updatedAt?: number;
  /** ⭐ #318. Unix seconds, while the post is scheduled, or private with a date (#409). */
  scheduledFor?: number | null;
}

/**
 * ⚠️ One form for writing and for editing. A second component for the edit case
 * would be a second place for the publish payload to be assembled, and the two
 * would drift - which is the same reasoning that made publishAction and
 * POST /api/admin/posts share performPublish().
 */
export function PostForm({
  existing,
  serverDraft,
  revision,
  tagSuggestions = [],
  categorySuggestions = [],
}: {
  existing?: ExistingPost;
  /** ⭐ #302 part 2. The newest autosave made after the post was last saved, if any. */
  serverDraft?: PendingAutosave;
  /** ⭐ #317. A revision opened from the history page, to restore into the editor. */
  revision?: PendingAutosave;
  /** ⭐ #217. Tags I have used before, most-used first. */
  tagSuggestions?: TagRef[];
  /** ⭐ #242. Categories in use, most-used first. */
  categorySuggestions?: TagRef[];
}) {
  const [title, setTitle] = useState(existing?.title ?? '');
  const [slug, setSlug] = useState(existing?.slug ?? '');
  // ⛔ An existing post's slug counts as touched. Re-deriving it from the title
  // would silently change the URL of something already published, and every
  // link to it.
  const [slugTouched, setSlugTouched] = useState(existing !== undefined);
  const [summary, setSummary] = useState(existing?.summary ?? '');
  const [pinned, setPinned] = useState(existing?.pinned ?? false);
  const [tagText, setTagText] = useState((existing?.tags ?? []).join(', '));
  const [category, setCategory] = useState(existing?.category ?? '');
  const [doc, setDoc] = useState<JSONContent>(existing?.doc ?? EMPTY);
  /**
   * ⭐ #246. An imported file REPLACES the document, so the editor is remounted with
   * it as its starting content — the one way in PostEditor already has — rather than
   * reaching into the editor from here.
   */
  const [startingDoc, setStartingDoc] = useState<JSONContent>(existing?.doc ?? EMPTY);
  const [editorKey, setEditorKey] = useState(0);
  const [id, setId] = useState<string | undefined>(existing?.id);
  const [result, setResult] = useState<PublishActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  /** ⭐ #318. When the post is scheduled to go up, as the SERVER last accepted it. */
  const [scheduledAt, setScheduledAt] = useState<number | null>(
    existing?.status === 'scheduled' ? (existing.scheduledFor ?? null) : null,
  );
  const [scheduleOpen, setScheduleOpen] = useState(false);
  /** ⭐ #409. The status the SERVER last accepted. While it is private, every button says so. */
  const [status, setStatus] = useState<ExistingPost['status'] | undefined>(existing?.status);
  const isPrivate = status === 'private';
  const [privateOpen, setPrivateOpen] = useState(false);
  /** When it opens itself, as a `datetime-local` value; '' for never. */
  const [opensValue, setOpensValue] = useState(() =>
    existing?.status === 'private' && existing.scheduledFor ? localInputValue(existing.scheduledFor) : '',
  );
  const opensAt = opensValue ? Math.floor(new Date(opensValue).getTime() / 1000) : null;
  /** The `datetime-local` value: the browser's own zone, which is mine. */
  const [scheduleValue, setScheduleValue] = useState('');

  const effectiveSlug = slugTouched ? slug : suggestSlug(title);

  /**
   * ⭐ #302. The local copy. `fields` is the form as it stands; `saved` is what the
   * server last accepted. While they differ, a copy is kept in this browser.
   */
  const fields: DraftFields = useMemo(
    () => ({ title, slug, slugTouched, summary, pinned, tagText, category, doc }),
    [title, slug, slugTouched, summary, pinned, tagText, category, doc],
  );
  const [saved, setSaved] = useState<DraftFields>(fields);
  /**
   * ⚠️ Read ONCE, when the form first renders on the client. The server has no
   * storage, so it renders null — and the banner below only appears once
   * `onClient` is true, which is false during hydration, so the server's markup and
   * the client's first render agree. A copy equal to what loaded is not unsaved work.
   */
  /**
   * ⭐ #317. A revision I asked for is offered first — but any unsaved copy is offered
   * NEXT, whatever I do with the revision. ⛔ My first version dropped it: declining the
   * revision left the form equal to the saved post, and the local-copy effect cleared the
   * browser's unsaved work as "nothing unsaved" — work I had never been shown.
   */
  const [unsavedCopy] = useState<Recovered | null>(() => {
    const local = readDraft(browserStorage(), draftKey(existing?.id));
    const browser: Recovered | null =
      local && !sameContent(local, fields) ? { source: 'browser', at: local.savedAt, copy: local } : null;
    const server: Recovered | null =
      serverDraft && !sameBody(serverDraft, fields) ? { source: 'server', at: serverDraft.at * 1000, copy: serverDraft } : null;
    // ⚠️ The NEWER of the two. Discard below clears both, so one answer covers them.
    if (browser && server) return browser.at >= server.at ? browser : server;
    return browser ?? server;
  });
  const [recovered, setRecovered] = useState<Recovered | null>(() =>
    revision ? { source: 'revision', at: revision.at * 1000, copy: revision } : unsavedCopy,
  );
  /** After a banner is answered: a revision hands over to the unsaved copy, if there is one. */
  const next = (answered: Recovered) => (answered.source === 'revision' ? unsavedCopy : null);
  const onClient = useSyncExternalStore(never, () => true, () => false);
  const [localCopy, setLocalCopy] = useState<WriteResult | null>(null);
  const unsaved = !sameContent(fields, saved);

  /**
   * ⛔ PAUSED while a recovered copy is waiting for my answer: writing now would
   * overwrite the copy I have not looked at yet with whatever I typed first.
   */
  useEffect(() => {
    if (recovered) return;
    const storage = browserStorage();
    const key = draftKey(id);
    if (!unsaved) {
      clearDraft(storage, key);
      return;
    }
    const timer = setTimeout(() => setLocalCopy(writeDraft(storage, key, fields)), LOCAL_COPY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [fields, id, recovered, unsaved]);

  /**
   * ⚠️ The delay above means the last few hundred milliseconds of typing are not yet
   * written — exactly the moment I switch tabs or click away. So hiding the page,
   * leaving it, or this form unmounting on a client-side navigation all write
   * immediately. A ref, because these listeners outlive any one render.
   */
  const latest = useRef({ fields, id, recovered, unsaved });
  useEffect(() => {
    latest.current = { fields, id, recovered, unsaved };
  });
  useEffect(() => {
    const flush = () => {
      const now = latest.current;
      if (now.recovered || !now.unsaved) return;
      setLocalCopy(writeDraft(browserStorage(), draftKey(now.id), now.fields));
    };
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  function restore(found: Recovered) {
    const copy = found.copy;
    setTitle(copy.title);
    setSummary(copy.summary);
    // ⚠️ A server autosave holds the title, summary and body only; the rest of the form
    // keeps what loaded.
    if (found.source === 'browser') {
      setSlug(found.copy.slug);
      setSlugTouched(found.copy.slugTouched);
      setPinned(found.copy.pinned);
      setTagText(found.copy.tagText);
      setCategory(found.copy.category);
    }
    setDoc(copy.doc);
    setStartingDoc(copy.doc);
    setEditorKey((key) => key + 1);
    setRecovered(next(found));
  }

  /** ⛔ Every unsaved copy goes: the browser's and the server's autosaves after the last save. */
  function discard() {
    // ⛔ #317. Declining an old revision deletes NOTHING: history is not unsaved work.
    if (recovered?.source !== 'revision') {
      clearDraft(browserStorage(), draftKey(id));
      if (serverDraft && id) void discardAutosavesAction(id).catch(() => undefined);
    }
    setRecovered(recovered ? next(recovered) : null);
  }

  /**
   * ⭐ #302 part 2. The server autosave: once typing has paused for ten seconds, an
   * `autosave` revision of the title, summary and body. Only for a post that exists —
   * a new one has nowhere to hang a revision until its first save, which since #332 it
   * makes on its own (below). Paused, like the local copy, while a banner waits.
   *
   * ⛔ The status shows the server's ANSWER, never the request: a refusal shows its
   * reason, and a request that never came back says so (a rejection, not a bad status —
   * 2026-09-18).
   */
  const [serverCopy, setServerCopy] = useState<AutosaveActionResult | null>(null);
  const lastAutosaved = useRef<string | null>(null);
  useEffect(() => {
    if (!id || recovered || !unsaved) return;
    const body = JSON.stringify([fields.title, fields.summary, fields.doc]);
    if (body === lastAutosaved.current) return;
    const timer = setTimeout(() => {
      // ⛔ docJson as a string — see autosaveAction: an object lost its attrs on the way.
      autosaveAction({ id, title: fields.title, summary: fields.summary, docJson: JSON.stringify(fields.doc) }).then(
        (answer) => {
          if (answer.ok) lastAutosaved.current = body;
          setServerCopy(answer);
        },
        () => setServerCopy({ ok: false, error: 'the server did not answer' }),
      );
    }, SERVER_AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [fields, id, recovered, unsaved]);

  /**
   * ⚠️ Over the document's TEXT, not its HTML. `$x^2$` is plain text inside a
   * paragraph, so looking at the rendered markup would never see it - and that
   * is exactly the syntax the editor swallows silently.
   */
  const hints = findUnsupported(plainTextOf(doc));

  /**
   * ⭐ #332. A NEW post saves itself as a draft, once it has a title and typing has
   * paused — through `save`, the path the Save draft button takes.
   *
   * ⛔ #302 kept a new post's copy in this browser only, offered back only on New post.
   * It worked, and closing the tab still read as lost: the post was in no list and on no
   * other device, because it did not exist. From the first save on, the autosave above
   * takes over, as it does for every existing post.
   *
   * ⚠️ `firstSave` holds the request in flight, so a Publish clicked meanwhile updates
   * THAT post instead of creating a second one with the same slug.
   */
  const [autoDraft, setAutoDraft] = useState<{ ok: true; at: number } | { ok: false; error: string } | null>(null);
  const firstSave = useRef<Promise<string | undefined> | null>(null);
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => {
    if (id || recovered || !unsaved || !title.trim() || firstSave.current) return;
    const timer = setTimeout(() => {
      const attempt = saveRef.current('draft').then(
        (outcome) => {
          setAutoDraft(outcome.ok ? { ok: true, at: Date.now() } : { ok: false, error: outcome.error });
          return outcome.ok ? outcome.id : undefined;
        },
        () => {
          setAutoDraft({ ok: false, error: 'the server did not answer' });
          return undefined;
        },
      );
      firstSave.current = attempt;
      // A refused first save is tried again on the next change.
      void attempt.then((created) => {
        if (!created) firstSave.current = null;
      });
    }, SERVER_AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [fields, id, recovered, unsaved, title]);

  /**
   * ⚠️ The answer is acted on only after the server gives it. The save indicator must
   * never be optimistic - my plan lists "the editor loses work" as a
   * risk, and an indicator that says Saved before the write lands is how that happens
   * without anyone noticing.
   */
  async function save(status: SaveAs, scheduledFor?: number | null): Promise<PublishActionResult> {
    // ⚠️ What is SENT, captured now: typing that lands while this is in flight is
    // still unsaved afterwards, and must keep its local copy.
    const sent = fields;
    const target = id ?? (firstSave.current ? await firstSave.current : undefined);
    const outcome = await publishAction({
      id: target,
      slug: effectiveSlug,
      title,
      summary,
      docJson: JSON.stringify(doc),
      status,
      pinned,
      tags: splitTagInput(tagText),
      category,
      ...(status === 'scheduled' || status === 'private' ? { scheduledFor } : {}),
    });
    if (outcome.ok) {
      // ⭐ #318. From the server's answer: scheduled only if it accepted a schedule.
      setScheduledAt(outcome.status === 'scheduled' ? (scheduledFor ?? null) : null);
      setScheduleOpen(false);
      setStatus(outcome.status);
      /**
       * ⭐ #302. Only a save the server ACCEPTED retires the local copy. A refused
       * save, and one that never answered, leave it exactly where it was. The
       * `new` slot goes too: once saved, this post's copy lives under its id.
       */
      clearDraft(browserStorage(), draftKey(id));
      clearDraft(browserStorage(), draftKey(outcome.id));
      setSaved(sent);
      setServerCopy(null);
      lastAutosaved.current = null;
      /**
       * ⛔ #332. And the ADDRESS STAYS /admin/posts/new, on purpose. I first moved it to
       * the edit page with replaceState, and in 2 of 5 Firefox runs the refresh that
       * follows a save then fetched the EDIT route — a different page — and swapped the
       * whole form out from under the cursor. The status line links to the post instead.
       */
      setId(outcome.id);
    }
    return outcome;
  }

  function submit(status: SaveAs, scheduledFor?: number | null) {
    setResult(null);
    startTransition(async () => {
      // ⛔ #406. A request that never came back is a rejection, not an `ok: false`.
      const outcome = await save(status, scheduledFor).catch((): PublishActionResult => ({ ok: false, error: NO_ANSWER }));
      setResult(outcome);
      if (!outcome.ok) return;
      setAutoDraft(null);
      // ⚠️ Here and not in `save`: a new post saving itself must not close the panel I am in.
      setPrivateOpen(false);
      if (outcome.status !== 'private') setOpensValue('');
    });
  }

  return (
    <>
      {onClient && recovered && (
        <RecoveredBanner
          found={recovered}
          pendingAfter={next(recovered)}
          serverSavedAt={existing?.updatedAt}
          onRestore={() => restore(recovered)}
          onDiscard={discard}
        />
      )}

      <label htmlFor="title">Title</label>
      <input
        id="title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="What is this post called?"
      />

      <label htmlFor="slug">Slug</label>
      <input
        id="slug"
        value={effectiveSlug}
        onChange={(e) => {
          setSlugTouched(true);
          setSlug(e.target.value);
        }}
        placeholder="lower-case-words-with-dashes"
      />

      <label htmlFor="summary">Summary</label>
      <input
        id="summary"
        value={summary}
        onChange={(e) => setSummary(e.target.value)}
        placeholder="One sentence, used in listings and search results"
      />

      {/*
        ⭐ #212. The column, the type and the home page's
        `orderBy(desc(posts.pinned), ...)` have been there since the first
        migration; this checkbox is the entire missing piece.

        ⚠️ The hint says WHERE it does and does not apply, because the feed is
        chronological on purpose — a pinned old post arriving at the top of
        somebody's reader is wrong, and that decision is already written down in
        db/queries/posts.ts.
      */}
      {/*
        ⭐ #217, ADR-0004 D1. Free text, matched by slug. The preview under the
        field uses the SAME parseTags the server saves with, so "joins Maths" here
        is what will happen, not a guess about it.

        ⚠️ Not a <datalist>: it matches the WHOLE field, so after "Maths, R" it
        suggests nothing. The tags I have used are buttons instead, most-used
        first, which is what keeps one tag from becoming three.
      */}
      {/*
        ⭐ #242, ADR-0004 D2. ONE category, or none when the field is empty. The ones I
        have are chips under it (#304), and typing a new name still makes a new one.
      */}
      <label htmlFor="category">Category</label>
      <input
        id="category"
        value={category}
        onChange={(e) => setCategory(e.target.value)}
        placeholder="One, or none: Engineering, Life"
        autoComplete="off"
      />
      <CategoryChips text={category} known={categorySuggestions} onChange={setCategory} />
      <CategoryPreview text={category} known={categorySuggestions} />

      <label htmlFor="tags">Tags</label>
      <input
        id="tags"
        value={tagText}
        onChange={(e) => setTagText(e.target.value)}
        placeholder="Comma-separated: Maths, Rust, 数学"
        autoComplete="off"
      />
      <TagPreview text={tagText} known={tagSuggestions} />
      <TagChips text={tagText} known={tagSuggestions} onChange={setTagText} />

      <label className="check" htmlFor="pinned">
        <input
          id="pinned"
          type="checkbox"
          checked={pinned}
          onChange={(e) => setPinned(e.target.checked)}
        />
        Pin to the top of the home page
      </label>
      <span className="hint">
        Pinned posts come first for a visitor. The RSS and Atom feeds stay in date order.
      </span>

      {/*
        ⛔ #184. No wrapper and no second column. #147 put the reference beside
        the editor, which cost the writing column 17rem of a 52rem page on every
        post whether I was reading it or not. It is a strip docked to the bottom
        of the window now — out of the layout entirely — so the editor is as wide
        as the page allows.
      */}
      <MarkdownTools
        title={title}
        slug={effectiveSlug}
        doc={doc}
        onImport={(imported) => {
          setStartingDoc(imported.doc);
          setDoc(imported.doc);
          setEditorKey((key) => key + 1);
          if (imported.title && !title.trim()) setTitle(imported.title);
        }}
      />
      <PostEditor key={editorKey} initialContent={startingDoc} onChange={setDoc} />
      <PublishedPreview docJson={() => JSON.stringify(doc)} />
      <EditorGuide hints={hints} />

      {onClient && unsaved && !recovered && <LocalCopyStatus result={localCopy} server={serverCopy} />}
      {onClient && !recovered && <FirstSaveStatus id={id} isNew={!id} unsaved={unsaved} hasTitle={title.trim() !== ''} autoDraft={autoDraft} />}

      <div className="actions">
        {/*
          ⛔ #409. On a private post the first button keeps it private, and making it public
          is another button that asks. The button my hand knows must never be the one that
          shows everybody something I wrote for myself.
        */}
        {isPrivate ? (
          <>
            <button type="button" onClick={() => submit('private', opensAt)} disabled={pending || !title.trim()}>
              {pending ? 'Working…' : 'Save, still private'}
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                if (confirm(MAKE_PUBLIC)) submit('published');
              }}
              disabled={pending || !title.trim()}
            >
              Make public…
            </button>
          </>
        ) : (
          <button type="button" onClick={() => submit('published')} disabled={pending || !title.trim()}>
            {pending ? 'Working…' : existing?.status === 'published' ? 'Update' : 'Publish'}
          </button>
        )}
        <button
          type="button"
          className="secondary"
          onClick={() => submit('draft')}
          disabled={pending || !title.trim()}
        >
          Save as draft
        </button>
        {!isPrivate && (
          <>
            <button
              type="button"
              className="secondary"
              aria-expanded={scheduleOpen}
              onClick={() => setScheduleOpen((open) => !open)}
              disabled={pending || !title.trim()}
            >
              Schedule…
            </button>
            <button
              type="button"
              className="secondary"
              aria-expanded={privateOpen}
              onClick={() => setPrivateOpen((open) => !open)}
              disabled={pending || !title.trim()}
            >
              Keep private…
            </button>
          </>
        )}
      </div>

      {/* ⭐ #409. Rendered on the client only, like every local time on this form. */}
      {onClient && (isPrivate || privateOpen) && (
        <div className="keepprivate">
          <strong>Only I can read it.</strong> It is on no page, feed, search or sitemap, and its address answers like one
          that never existed.
          <div className="schedule">
            <label htmlFor="opens-at">Open it to everyone on (my time, or leave empty for never)</label>
            <input id="opens-at" type="datetime-local" value={opensValue} onChange={(e) => setOpensValue(e.target.value)} />
            {!isPrivate && (
              <button type="button" disabled={pending} onClick={() => submit('private', opensAt)}>
                Keep it private
              </button>
            )}
          </div>
          <p className="hint">
            Pictures are different: each is at an address nobody can guess, but it opens for anyone who has it.
            {status === 'published' && ' This post is public now, so somebody may already have read or copied it.'}
          </p>
        </div>
      )}

      {/*
        ⭐ #318. The time is typed in MY zone (datetime-local has none, so the browser's
        is used) and sent as unix seconds. ⚠️ Rendered only on the client, like every
        local time on this form: the server would format it in UTC, and the two renders
        would disagree.
      */}
      {scheduleOpen && (
        <div className="schedule">
          <label htmlFor="schedule-at">Publish at (your time)</label>
          <input
            id="schedule-at"
            type="datetime-local"
            value={scheduleValue}
            onChange={(e) => setScheduleValue(e.target.value)}
          />
          <button
            type="button"
            disabled={pending || !scheduleValue}
            onClick={() => submit('scheduled', Math.floor(new Date(scheduleValue).getTime() / 1000))}
          >
            Schedule
          </button>
        </div>
      )}
      {onClient && scheduledAt !== null && (
        <p className="scheduled-note">
          Scheduled for <strong>{new Date(scheduledAt * 1000).toLocaleString()}</strong> — it goes up within a minute or
          two of then, on its own.{' '}
          <button type="button" className="secondary" disabled={pending} onClick={() => submit('draft')}>
            Unschedule
          </button>
        </p>
      )}

      {existing && (
        <p className="meta">
          Editing an existing post — <a href="/admin/posts">back to all posts</a>
        </p>
      )}

      {result?.ok === true && (
        <div className="msg ok">
          <strong>
            {result.status === 'published' ? 'Published.' : result.status === 'scheduled' ? 'Scheduled.' : result.status === 'private' ? 'Saved, and private.' : 'Saved as a draft.'}
          </strong>{' '}
          {result.status === 'published' ? (
            <a href={result.url}>View it</a>
          ) : result.status === 'scheduled' ? (
            <>Not visible to anyone until then.</>
          ) : result.status === 'private' ? (
            <>
              {opensAt ? `Only I can read it until ${new Date(opensAt * 1000).toLocaleString()}.` : 'Only I can read it.'}{' '}
              <a href={`/admin/posts/${result.id}/read`}>Read it</a>
            </>
          ) : (
            <>Drafts are not visible to anyone else.</>
          )}
          {result.purgeFailures.length > 0 && (
            <p>
              ⚠️ The post is live, but the cache purge did not complete:{' '}
              {result.purgeFailures.join('; ')}. The edge may serve the old version for up to an
              hour.
            </p>
          )}
          {/* ⭐ #118. Why a published post has no link-preview picture — never silent. */}
          {result.cardNote && <p className="cardnote">No social card: {result.cardNote}.</p>}
          {/* ⭐ #245. Each embed that became a plain link, and why. */}
          {result.embedNotes?.map((note) => (
            <p key={note} className="embednote">
              Embed: {note}.
            </p>
          ))}
        </div>
      )}
      {result?.ok === false && (
        <div className="msg err">
          <strong>Not saved.</strong> {result.error}
          {result.reason && <> ({result.reason})</>}
        </div>
      )}
    </>
  );
}

type SaveAs = 'draft' | 'published' | 'scheduled' | 'private';

export const MAKE_PUBLIC = 'Make this private post public? Everyone can read it from now on.';

/** Unix seconds as a `datetime-local` value, in my own zone: that input has none. */
export function localInputValue(seconds: number): string {
  const at = new Date(seconds * 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
}

export const NO_ANSWER = 'The server did not answer. Everything I wrote is still in the editor, so try again before closing this tab.';

const when = (ms: number) => new Date(ms).toLocaleString();

/**
 * ⭐ #302. Unsaved work found in this browser. Never applied without asking: the
 * server copy may be newer, and the banner says so when it is.
 */
function RecoveredBanner({
  found,
  pendingAfter,
  serverSavedAt,
  onRestore,
  onDiscard,
}: {
  found: Recovered;
  /** ⭐ #317. Unsaved work waiting behind a revision. */
  pendingAfter?: Recovered | null;
  serverSavedAt?: number;
  onRestore: () => void;
  onDiscard: () => void;
}) {
  const serverIsNewer = serverSavedAt !== undefined && serverSavedAt * 1000 > found.at;
  const where = found.source === 'browser' ? 'in this browser' : 'on the server, autosaved';
  return (
    <div className="msg warn recovered" role="alert">
      {found.source === 'revision' ? (
        <strong>The revision from {when(found.at)} is ready to restore. Restoring puts it in the editor; nothing is saved until I press a save button.</strong>
      ) : (
        <strong>Unsaved changes from {when(found.at)} were found {where}.</strong>
      )}{' '}
      {found.copy.title.trim() && <>Title: “{found.copy.title}”. </>}
      {found.source === 'revision' && pendingAfter && (
        <p>⚠️ There are also unsaved changes from {when(pendingAfter.at)}; they are offered next.</p>
      )}
      {serverIsNewer && (
        <p>
          ⚠️ This post was saved after that, at {when(serverSavedAt * 1000)}. Restoring puts the
          older text in the editor; nothing is saved until I press a save button.
        </p>
      )}
      {found.source !== 'revision' && <p className="hint">No new copy is kept until I choose.</p>}
      <div className="actions">
        <button type="button" onClick={onRestore}>
          Restore them
        </button>
        <button type="button" className="secondary" onClick={onDiscard}>
          Discard
        </button>
      </div>
    </div>
  );
}

/**
 * ⭐ #302. Says what the browser actually did — read back, not assumed. A copy that
 * could not be kept is said out loud, because that is the case where closing the tab
 * loses the work.
 */
function LocalCopyStatus({ result, server }: { result: WriteResult | null; server: AutosaveActionResult | null }) {
  const time = (ms: number) => new Date(ms).toLocaleTimeString();
  const serverLine = server?.ok ? <> · autosaved to the server ({time(server.at * 1000)})</> : null;
  return (
    <>
      {result === null ? (
        <p className="localcopy hint">Unsaved changes{serverLine}.</p>
      ) : result.ok ? (
        <p className="localcopy hint">
          Unsaved changes — a copy is kept in this browser ({time(result.at)}){serverLine}.
        </p>
      ) : (
        <p className="localcopy error" role="alert">
          ⚠️ Unsaved changes, and this browser is not keeping a copy: {result.reason}. Save before
          closing this tab.
        </p>
      )}
      {server && !server.ok && (
        <p className="localcopy error autosave-error" role="alert">
          ⚠️ Not autosaved to the server: {server.error}.
        </p>
      )}
    </>
  );
}

/**
 * ⭐ #332. Whether a NEW post exists on the server yet — the line that says "it is in
 * Posts now", or why it is not.
 */
function FirstSaveStatus({
  id,
  isNew,
  unsaved,
  hasTitle,
  autoDraft,
}: {
  id: string | undefined;
  isNew: boolean;
  unsaved: boolean;
  hasTitle: boolean;
  autoDraft: { ok: true; at: number } | { ok: false; error: string } | null;
}) {
  if (autoDraft?.ok) {
    return (
      <p className="localcopy hint autodraft">
        Saved as a draft on its own ({new Date(autoDraft.at).toLocaleTimeString()}) — it is in Posts now
        {id && <> · <a href={`/admin/posts/${id}/edit`}>its own page</a></>}.
      </p>
    );
  }
  if (!isNew) return null;
  if (autoDraft && !autoDraft.ok) {
    return (
      <p className="localcopy error autodraft" role="alert">
        ⚠️ Not saved as a draft yet: {autoDraft.error}.
      </p>
    );
  }
  if (unsaved && !hasTitle) {
    return <p className="localcopy hint autodraft">Give it a title and it saves itself as a draft.</p>;
  }
  return null;
}

/**
 * ⭐ #217. What the tag field will save, read back before I press Publish: a name
 * that matches an existing tag's slug JOINS it, under that tag's name.
 */
function TagPreview({ text, known }: { text: string; known: TagRef[] }) {
  const parsed = parseTags(splitTagInput(text));
  if ('error' in parsed) return <p className="tagpreview error" role="alert">{parsed.error}</p>;
  if (parsed.tags.length === 0) return null;
  return (
    <p className="tagpreview" aria-live="polite">
      {parsed.tags.map((tag) => {
        const existing = known.find((k) => k.slug === tag.slug);
        return (
          <span key={tag.slug} className={existing ? 'tagchip existing' : 'tagchip new'}>
            {tag.name}
            <small>{existing ? (existing.name === tag.name ? ' existing' : ` joins ${existing.name}`) : ' new'}</small>
          </span>
        );
      })}
    </p>
  );
}

/** ⭐ #242. As for tags: says whether the name joins an existing category. */
function CategoryPreview({ text, known }: { text: string; known: TagRef[] }) {
  const parsed = parseCategory(text);
  if ('error' in parsed) return <p className="tagpreview error" role="alert">{parsed.error}</p>;
  if (!parsed.category) return null;
  const { slug, name } = parsed.category;
  const existing = known.find((k) => k.slug === slug);
  return (
    <p className="tagpreview" aria-live="polite">
      <span className={existing ? 'tagchip existing' : 'tagchip new'}>
        {name}
        <small>{existing ? (existing.name === name ? ' existing' : ` joins ${existing.name}`) : ' new'}</small>
      </span>
    </p>
  );
}
