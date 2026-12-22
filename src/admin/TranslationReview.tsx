'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import type { Editor, JSONContent } from '@tiptap/react';
import { saveTranslationAction, takeDownTranslationAction } from '@/app/(admin)/admin/(signed-in)/posts/review-actions';
import { ChineseNames } from './ChineseNames';
import { markBlocks, markedBlocks } from '@/editor/block-marks';
import { PostEditor } from '@/editor/Editor';
import { browserStorage, clearDraft, draftKey, draftsUnder, writeDraft } from '@/editor/localDraft';
import type { WriteResult } from '@/editor/localDraft';
import { PublishedPreview } from '@/editor/PublishedPreview';
import type { NamedThing } from '@/db/queries/names';
import { beside, kindOf, normalBlocks } from '@/translate/blocks';
import type { ReviewResult } from '@/translate/review';
import type { JsonNode, Problem } from '@/translate/tagged';

/**
 * ⭐ #347. The English on the left, the Chinese on the right in the real editor.
 *
 * The left side follows: whatever I am reading or typing on the right, the English block
 * it came from is level with it and lit.
 */

export const LOCAL_COPY_DELAY_MS = 800;

interface Words {
  title: string;
  summary: string;
  doc: JSONContent;
}

export interface TranslationReviewProps {
  postId: string;
  published: boolean;
  english: Words & { revisionId: string | null };
  behind: number;
  /** What changed in the English since the Chinese was made; null when that is not known. */
  since: { changed: number[]; removed: number; title: boolean } | null;
  chinese: Words & { status: string; mine: boolean; version: string | null; problems: Problem[]; updatedAt: number };
  /** ⭐ #369. What the post is filed under. */
  names: NamedThing[];
  /** One from its history, to be offered. */
  revision?: Words & { at: number };
}

interface Offer {
  from: 'history' | 'browser';
  at: number;
  words: Words;
  /** ⛔ It was typed over another version than the one here now, whatever the times say. */
  stale: boolean;
  /** Where it is kept, for one from this browser. */
  key?: string;
  blocks?: number[];
}

const never = () => () => undefined;
const fingerprint = ({ title, summary, doc }: Words) => JSON.stringify([title, summary, normalBlocks(doc as JsonNode)]);
/** ⚠️ False for a copy written by a newer version of the site, seen after a rollback. */
const readable = (words: Words) => {
  try {
    return fingerprint(words) !== '';
  } catch {
    return false;
  }
};
const when = (ms: number) => new Date(ms).toLocaleString();
const kinds = (editor: Editor) => {
  const out: string[] = [];
  editor.state.doc.forEach((node) => out.push(kindOf(node.toJSON() as JsonNode)));
  return out;
};
/** Each top-level block's place on the screen. */
const boxes = (editor: Editor) => {
  const out: (DOMRect | null)[] = [];
  editor.state.doc.forEach((_, offset) => {
    const dom = editor.view.nodeDOM(offset);
    out.push(dom instanceof HTMLElement ? dom.getBoundingClientRect() : null);
  });
  return out;
};
const startOf = (editor: Editor, block: number) => {
  let at = 0;
  editor.state.doc.forEach((_, offset, i) => {
    if (i === block) at = offset;
  });
  return at;
};

export function TranslationReview(props: TranslationReviewProps) {
  const { postId, english, chinese } = props;
  const prefix = draftKey(`${postId}:zh`);
  // ⛔ Its own for each time the page is opened: two tabs with one key delete each other's copy.
  const [key] = useState(() => `${prefix}:${Math.random().toString(36).slice(2)}`);
  const [title, setTitle] = useState(chinese.title);
  const [summary, setSummary] = useState(chinese.summary);
  const [doc, setDoc] = useState<JSONContent>(chinese.doc);
  const [starting, setStarting] = useState<{ doc: JSONContent; n: number }>({ doc: chinese.doc, n: 0 });
  const [version, setVersion] = useState(chinese.version);
  const [status, setStatus] = useState(chinese.status);
  const [mine, setMine] = useState(chinese.mine);
  const [behind, setBehind] = useState(props.behind);
  const [problems, setProblems] = useState(chinese.problems);
  const [caughtUp, setCaughtUp] = useState(false);
  /** The English was saved again while this page was open, so the left side is an old one. */
  const [moved, setMoved] = useState(false);
  const [gone, setGone] = useState(false);
  const [result, setResult] = useState<ReviewResult | { ok: true; down: true; purgeFailures: string[] } | null>(null);
  const [pending, startTransition] = useTransition();
  /** The version what I am typing is typed over. A ref: the copy written as the tab closes needs it too. */
  const over = useRef(chinese.version);
  const live = status === 'reviewed' || status === 'human';

  const words = useMemo<Words>(() => ({ title, summary, doc }), [title, summary, doc]);
  const [saved, setSaved] = useState(() => fingerprint(words));
  const unsaved = fingerprint(words) !== saved;

  // ---- What was typed and not saved -------------------------------------------------
  const onClient = useSyncExternalStore(never, () => true, () => false);
  const [found] = useState(() => draftsUnder(browserStorage(), prefix).filter(({ draft }) => readable(draft)));
  const [offers, setOffers] = useState<Offer[]>(() => [
    ...(props.revision ? [{ from: 'history' as const, at: props.revision.at * 1000, words: props.revision, stale: false }] : []),
    ...found
      .filter(({ draft }) => fingerprint(draft) !== fingerprint(words))
      .map(({ key: at, draft }) => ({ from: 'browser' as const, at: draft.savedAt, words: draft, stale: (draft.version ?? null) !== chinese.version, key: at, blocks: draft.blocks })),
  ]);
  const offer = offers[0];
  const [localCopy, setLocalCopy] = useState<WriteResult | null>(null);
  /** Where the listed problems are now. A ref: it is also asked for as the tab closes. */
  const whereProblems = useRef<() => number[] | undefined>(() => undefined);
  const keep = useCallback(
    (w: Words) =>
      setLocalCopy(
        writeDraft(browserStorage(), key, { ...w, version: over.current, blocks: whereProblems.current(), slug: '', slugTouched: true, pinned: false, tagText: '', category: '' }),
      ),
    [key],
  );
  useEffect(() => {
    // One that says what is already saved is not unsaved work, and later it would look like it.
    for (const { key: at, draft } of found) if (fingerprint(draft) === fingerprint(chinese)) clearDraft(browserStorage(), at);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, about what was here when it opened
  }, []);
  useEffect(() => {
    // ⛔ Not while something is on offer: writing now would replace what I have not seen.
    if (offer) return;
    if (!unsaved) {
      clearDraft(browserStorage(), key);
      return;
    }
    const timer = setTimeout(() => keep(words), LOCAL_COPY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [offer, unsaved, words, key, keep]);
  // The last letters before the tab goes, which the delay above would lose.
  const failing = localCopy?.ok === false;
  const latest = useRef({ words, unsaved, offer, failing });
  useEffect(() => {
    latest.current = { words, unsaved, offer, failing };
  });
  useEffect(() => {
    const flush = () => {
      if (latest.current.unsaved && !latest.current.offer) keep(latest.current.words);
    };
    const hidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    // The browser's own "leave this page?", only when leaving really would lose something.
    const ask = (event: BeforeUnloadEvent) => {
      if (latest.current.unsaved && latest.current.failing) event.preventDefault();
    };
    window.addEventListener('beforeunload', ask);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('beforeunload', ask);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [keep]);

  function answer(taken: Offer, use: boolean) {
    if (use) {
      setTitle(taken.words.title);
      setSummary(taken.words.summary);
      setDoc(taken.words.doc);
      setStarting((s) => ({ doc: taken.words.doc, n: s.n + 1 }));
      // The list is about the text that was here. It says where each one went, or nobody knows.
      const at = taken.stale ? undefined : taken.blocks;
      setProblems((all) => all.map((problem, i) => (problem.path.length === 0 ? problem : { ...problem, path: [at?.[i] ?? -1, ...problem.path.slice(1)] })));
      whereProblems.current = () => at;
      // Mine now, under this tab's name, before the old one goes.
      keep(taken.words);
    }
    if (taken.key) clearDraft(browserStorage(), taken.key);
    setOffers((all) => all.slice(1));
  }

  // ---- The two sides ----------------------------------------------------------------
  const [left, setLeft] = useState<Editor | null>(null);
  const [right, setRight] = useState<Editor | null>(null);
  const source = useRef<HTMLDivElement>(null);
  const changed = props.since?.changed;

  useEffect(() => {
    if (left) markBlocks(left, 'was-changed', behind > 0 && !moved ? (changed ?? []) : []);
  }, [left, changed, behind, moved]);
  // ⚠️ Only when the editor is new or the list is: after that the marks move by themselves.
  useEffect(() => {
    if (!right) return;
    markBlocks(right, 'lost-marks', problems.map((problem) => problem.path[0] ?? -1));
    whereProblems.current = () => (right.isDestroyed ? undefined : markedBlocks(right, 'lost-marks', problems.length));
  }, [right, problems]);

  /** Which English block each Chinese one stands beside. Worked out again when the blocks change. */
  const pairs = useRef<{ of: string; at: number[] }>({ of: '', at: [] });
  const pairOf = useCallback((a: Editor, b: Editor) => {
    const chineseKinds = kinds(b);
    const of = chineseKinds.join('\n');
    if (pairs.current.of !== of) pairs.current = { of, at: beside(chineseKinds, kinds(a)) };
    return pairs.current.at;
  }, []);

  useEffect(() => {
    if (!left || !right) return;
    let frame = 0;
    let lit = -1;
    const follow = (block: number, y: number, part: number) => {
      const panel = source.current;
      const to = pairOf(left, right)[block];
      if (!panel || to === undefined || left.isDestroyed) return;
      if (lit !== to) markBlocks(left, 'is-here', [(lit = to)]);
      const box = boxes(left)[to];
      if (!box) return;
      // On a narrow screen the panel is above the editor, so its own top is the place.
      const frameBox = panel.getBoundingClientRect();
      const goal = Math.min(Math.max(y, frameBox.top + 40), frameBox.bottom - 60);
      panel.scrollTop += box.top + box.height * part - goal;
    };
    /** How far down the window something stuck to its top covers the Chinese. */
    const hidden = () => {
      const panel = source.current?.getBoundingClientRect();
      if (panel && panel.width > window.innerWidth / 2) return Math.max(0, panel.bottom);
      const bar = right.view.dom.closest('.editor-shell')?.querySelector('.toolbar')?.getBoundingClientRect();
      return bar && bar.top <= 0 ? bar.bottom : 0;
    };
    const later = (run: () => void) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(run);
    };
    /** Scrolling: whatever is a third of the way down is what I am reading. */
    const onScroll = () =>
      later(() => {
        // Unless I am writing in a block I can see: then that is the one, and a nudge of the
        // wheel must not move the light to another.
        if (right.isFocused) {
          const at = right.state.selection.$from.index(0);
          const box = boxes(right)[at];
          if (box && box.bottom > hidden() && box.top < window.innerHeight) return follow(at, box.top, 0);
        }
        const y = Math.max(window.innerHeight / 3, hidden() + 40);
        const all = boxes(right);
        let at = all.findIndex((box) => box !== null && box.bottom > y);
        if (at === -1) at = all.length - 1;
        const box = all[at];
        if (box) follow(at, Math.max(y, box.top), box.height > 0 ? Math.min(1, Math.max(0, (y - box.top) / box.height)) : 0);
      });
    const onCaret = () =>
      later(() => {
        const at = right.state.selection.$from.index(0);
        const box = boxes(right)[at];
        if (box) follow(at, box.top, 0);
        // The browser counts a caret as seen when it is under the English or the toolbar.
        if (right.isFocused) {
          const under = right.view.coordsAtPos(right.state.selection.head).top - hidden();
          if (under < 8) window.scrollBy(0, under - 48);
        }
      });
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    right.on('selectionUpdate', onCaret);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      right.off('selectionUpdate', onCaret);
    };
  }, [left, right, pairOf]);

  function goTo(block: number) {
    setGone(block < 0);
    if (!right || block < 0) return;
    const at = startOf(right, block);
    const chain = right.chain();
    // A picture has no inside: one place further is already the next block.
    (right.state.doc.nodeAt(at)?.isAtom ? chain.setNodeSelection(at) : chain.setTextSelection(at + 1)).focus().run();
    const dom = right.view.nodeDOM(at);
    if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'center' });
  }

  /**
   * ⛔ Stopped on the way DOWN, before the picture or formula sees it. Their click opens
   * the toolbar's panel by document position — and the toolbar belongs to the Chinese.
   */
  function onEnglishClick(event: React.MouseEvent) {
    event.stopPropagation();
    event.preventDefault();
    if (!left || !right || !window.getSelection()?.isCollapsed) return;
    const y = event.clientY;
    const block = boxes(left).findIndex((box) => box !== null && y >= box.top && y <= box.bottom);
    if (block === -1) return;
    const pairs = pairOf(left, right);
    // Its own, or the last one before it when it has none.
    goTo(pairs.includes(block) ? pairs.indexOf(block) : Math.max(0, pairs.filter((to) => to < block).length - 1));
  }

  // ---- Saving -----------------------------------------------------------------------
  function save(publish: boolean) {
    setResult(null);
    startTransition(async () => {
      const sent = words;
      let outcome: ReviewResult;
      try {
        outcome = await saveTranslationAction({
          postId,
          version,
          stood: status,
          title: sent.title,
          summary: sent.summary,
          docJson: JSON.stringify(sent.doc),
          publish,
          caughtUpTo: caughtUp ? english.revisionId : null,
          problemBlocks: right ? markedBlocks(right, 'lost-marks', problems.length) : [],
        });
      } catch {
        // ⛔ Not "nothing was saved": the answer is what got lost, and the save may have landed.
        outcome = { ok: false, error: 'no answer came back — the connection dropped, or I am signed out. It may have been saved all the same: reload to see' };
      }
      setResult(outcome);
      if (!outcome.ok) return;
      setSaved(fingerprint(sent));
      setVersion(outcome.version);
      over.current = outcome.version;
      setStatus(outcome.status);
      setMine(true);
      setBehind(outcome.behind);
      if (outcome.behind > (caughtUp ? 0 : behind)) setMoved(true);
      setCaughtUp(false);
      if (publish) setProblems([]);
    });
  }

  function takeDown() {
    setResult(null);
    startTransition(async () => {
      try {
        const outcome = await takeDownTranslationAction(postId);
        setResult(outcome.ok ? { ...outcome, down: true } : outcome);
        if (outcome.ok) setStatus('machine');
      } catch {
        setResult({ ok: false, error: 'no answer came back — reload to see whether it is down' });
      }
    });
  }

  const standing = live
    ? props.published
      ? 'live'
      : 'read, and live as soon as the post is'
    : mine
      ? 'not public — I have worked on it'
      : 'not public — a machine wrote it and I have not read it';

  return (
    <>
      <h1>Chinese</h1>
      <p className="lede">
        <a href={`/admin/posts/${postId}/edit`}>← {english.title}</a> · <span className="standing">{standing}</span> ·{' '}
        <a href={`/admin/posts/${postId}/revisions?lang=zh`}>History</a>
      </p>

      {onClient && offer && (
        <div className="msg warn recovered" role="alert">
          <strong>
            {offer.from === 'history' ? `The version from ${when(offer.at)} is ready to restore.` : `Unsaved changes from ${when(offer.at)} were found in this browser.`}
          </strong>{' '}
          Restoring puts it in the editor; nothing is saved until I press a save button. The editor waits for an answer.
          {offer.stale && (
            <p>
              ⚠️ The Chinese was saved or translated again since I started typing this. Restoring it replaces that newer text, which stays in the{' '}
              <a href={`/admin/posts/${postId}/revisions?lang=zh`}>history</a>.
            </p>
          )}
          <div className="actions">
            <button type="button" onClick={() => answer(offer, true)}>
              Restore
            </button>
            <button type="button" className="secondary" onClick={() => answer(offer, false)}>
              {offer.from === 'history' ? 'Leave it' : 'Discard'}
            </button>
          </div>
        </div>
      )}

      {moved && (
        <p className="msg warn" role="status">
          The English was saved again while this page was open, so the left side is an old one. Reload to compare with the new one.
        </p>
      )}

      {behind > 0 && !moved && (
        <div className="msg warn behind">
          The English was saved {behind} {behind === 1 ? 'time' : 'times'} since this was made.{' '}
          {props.since
            ? [
                props.since.changed.length > 0 && `${props.since.changed.length} changed or new ${props.since.changed.length === 1 ? 'block is' : 'blocks are'} marked on the left.`,
                props.since.removed > 0 && `${props.since.removed} ${props.since.removed === 1 ? 'was' : 'were'} removed.`,
                props.since.title && 'The title changed.',
              ]
                .filter(Boolean)
                .join(' ') || 'The text itself is the same.'
            : 'The version it was made from is no longer kept, so I cannot show what changed.'}
          <label className="check" htmlFor="caught-up">
            <input id="caught-up" type="checkbox" checked={caughtUp} onChange={(e) => setCaughtUp(e.target.checked)} />
            The Chinese says the same as this English now
          </label>
        </div>
      )}

      {problems.length > 0 && (
        <div className="msg warn">
          The translator lost links or formatting in {problems.length} {problems.length === 1 ? 'place' : 'places'}:
          <ul className="notes">
            {problems.map((problem, i) => (
              <li key={i}>
                {problem.path.length === 0 ? (
                  <>
                    {problem.attribute}: {problem.source.slice(0, 120)}
                  </>
                ) : (
                  <button type="button" className="linkish" onClick={() => right && goTo(markedBlocks(right, 'lost-marks', problems.length)[i]!)}>
                    {problem.source.slice(0, 120)}
                  </button>
                )}
                {problem.lost.length > 0 && (
                  <>
                    {' '}
                    — left out: <code>{problem.lost.join(', ')}</code>
                  </>
                )}
              </li>
            ))}
          </ul>
          {gone && <p role="status">That block is not in the text any more.</p>}
        </div>
      )}

      <div className="sides">
        <section className="english" aria-label="English" ref={source} onClickCapture={onEnglishClick} onPointerDownCapture={(e) => e.stopPropagation()}>
          <p className="source-title">{english.title}</p>
          {english.summary && <p className="hint">{english.summary}</p>}
          <PostEditor readOnly marks initialContent={english.doc} onEditor={setLeft} attributes={{ 'aria-label': 'The English', lang: 'en' }} />
        </section>

        {/* ⛔ inert while something is on offer: what was typed then was kept nowhere. */}
        <section className="chinese" aria-label="Chinese" inert={onClient && !!offer}>
          <label htmlFor="zh-title">Title</label>
          <input id="zh-title" lang="zh-Hans" value={title} onChange={(e) => setTitle(e.target.value)} />
          <label htmlFor="zh-summary">Summary</label>
          <input id="zh-summary" lang="zh-Hans" value={summary} onChange={(e) => setSummary(e.target.value)} />
          <ChineseNames names={props.names} />
          <PostEditor
            key={starting.n}
            marks
            initialContent={starting.doc}
            onChange={setDoc}
            onEditor={setRight}
            attributes={{ 'aria-label': 'The Chinese', lang: 'zh-Hans', spellcheck: 'false' }}
          />
          <PublishedPreview docJson={() => JSON.stringify(doc)} lang="zh-Hans" />

          {onClient && unsaved && !offer && (
            <p className={localCopy && !localCopy.ok ? 'localcopy error' : 'localcopy hint'}>
              Unsaved changes
              {localCopy?.ok && ' — a copy is kept in this browser'}
              {localCopy && !localCopy.ok && `, and this browser is not keeping a copy: ${localCopy.reason}`}.
            </p>
          )}

          <div className="actions">
            <button type="button" disabled={pending || !title.trim() || !!offer || (live && !unsaved && !caughtUp)} onClick={() => save(true)}>
              {pending ? 'Working…' : live ? 'Publish the changes' : 'I’ve read this — publish it'}
            </button>
            {live ? (
              <button type="button" className="secondary" disabled={pending} onClick={takeDown}>
                Take it down
              </button>
            ) : (
              <button type="button" className="secondary" disabled={pending || !title.trim() || !!offer || (!unsaved && !caughtUp)} onClick={() => save(false)}>
                Save, not public yet
              </button>
            )}
          </div>

          {result?.ok === false && (
            <p className="msg err" role="alert">
              <strong>Not done.</strong> {result.error}
            </p>
          )}
          {result?.ok === true && (
            <div className="msg ok" role="status">
              {'down' in result ? 'Taken down. No reader can see it.' : live ? (props.published ? 'Published.' : 'Saved. It goes up when the post does.') : 'Saved. No reader can see it.'}
              {result.purgeFailures.length > 0 && (
                <p>⚠️ The cache purge did not complete: {result.purgeFailures.join('; ')}. The edge may serve the old page for up to an hour.</p>
              )}
              {'cardNote' in result && result.cardNote && <p>No social card: {result.cardNote}.</p>}
              {'embedNotes' in result && result.embedNotes.map((note) => <p key={note}>Embed: {note}.</p>)}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
