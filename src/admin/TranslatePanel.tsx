'use client';

import { useEffect, useState } from 'react';
import {
  translateAction,
  translationStateAction,
  translatorUsageAction,
} from '@/app/(admin)/admin/(signed-in)/posts/translate-actions';
import type { TranslationState } from '@/translate/job';

/**
 * ⭐ #346. "Translate to Chinese", for one published post.
 *
 * ⚠️ It asks the server how it is going instead of refreshing the page: a refresh while I
 * am typing above is the race #332 was about.
 */
export const POLL_MS = 3000;

const when = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const number = (n: number) => n.toLocaleString('en-GB');

export interface TranslatePanelProps {
  postId: string;
  initial: TranslationState;
  /** Characters this post would use. */
  cost: number;
}

export function TranslatePanel({ postId, initial, cost }: TranslatePanelProps) {
  const [state, setState] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [usage, setUsage] = useState<string | null>(null);
  const working = state.job.state === 'working';
  const { stored } = state;

  // The number beside the button: at the start, and again when a translation is done.
  useEffect(() => {
    if (working) return;
    let gone = false;
    translatorUsageAction()
      .then((answer) => {
        if (!gone) setUsage(answer.ok ? `${number(answer.usage.used)} of ${number(answer.usage.limit)} used this month` : answer.error);
      })
      .catch(() => {
        if (!gone) setUsage('could not ask how much is used');
      });
    return () => {
      gone = true;
    };
  }, [working]);

  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => {
      translationStateAction(postId)
        .then((answer) => {
          if (answer.ok) setState(answer.translation);
          else setError(answer.error);
        })
        // ⚠️ One missed answer is not a failure: the job is on the server and carries on.
        .catch(() => undefined);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [working, postId]);

  async function start(replace: boolean) {
    setError(null);
    setAsking(false);
    try {
      const answer = await translateAction(postId, replace);
      if (answer.ok) setState(answer.translation);
      else setError(answer.error);
    } catch {
      setError('the server did not answer');
    }
  }

  return (
    <section className="previewlinks translate" aria-labelledby="translate-heading">
      <h2 id="translate-heading">Chinese</h2>
      <p className="hint">
        Sends this post as it was last saved to DeepL: {number(cost)} characters.{usage && <> {usage}.</>}
      </p>

      {asking ? (
        <p role="alert" className="msg warn">
          There is a Chinese version I have already read or edited. A new one replaces it, and no reader sees it until I have read
          that one too.{' '}
          <button type="button" className="danger" onClick={() => void start(true)}>
            Replace it
          </button>{' '}
          <button type="button" className="secondary" onClick={() => setAsking(false)}>
            Keep it
          </button>
        </p>
      ) : (
        <button type="button" className="secondary" disabled={working} onClick={() => (stored?.mine ? setAsking(true) : void start(false))}>
          {working ? 'Translating… this can take a minute' : stored ? 'Translate again' : 'Translate to Chinese'}
        </button>
      )}

      {(error ?? (state.job.state === 'failed' ? state.job.error : null)) && (
        <p className="msg err" role="alert">
          {error ?? (state.job.state === 'failed' && `It was not translated: ${state.job.error}`)}
        </p>
      )}

      {stored && (
        <p>
          <a href={`/admin/posts/${postId}/translation`}>
            {stored.live ? 'Read or change it' : 'Review it'}: <strong lang="zh-Hans">{stored.title}</strong>
          </a>{' '}
          · {stored.live ? 'live' : 'not public until I have read it'} · {when(stored.at)}
          {stored.behind > 0 && ` · the English was saved ${stored.behind} ${stored.behind === 1 ? 'time' : 'times'} since`}
          {stored.problems > 0 && ` · lost links or formatting in ${stored.problems} ${stored.problems === 1 ? 'place' : 'places'}`}
        </p>
      )}
    </section>
  );
}
