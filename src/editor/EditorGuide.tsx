'use client';

import { useEffect, useState } from 'react';
import { referenceEntries, MATHS_CRIB, NOT_YET } from './reference';
import type { UnsupportedHint } from './unsupported';

/**
 * ⭐ What the editor can do, and — just as importantly — what it cannot.
 *
 * ⛔ Issue #69. I typed `$x^2 = y$`, got the literal text, and reasonably
 * asked whether this was markdown at all. It behaves like markdown often enough
 * (`## `, `**bold**`, ` ```python `) to imply it always will, and then does not.
 *
 * So absence is listed as explicitly as presence. "Not yet, Phase 2" and "I
 * typed it wrong" are completely different situations that looked identical.
 *
 * ⭐ Issue #147 moved it from below the editor to a column beside it, so looking
 * something up no longer meant scrolling away from what I am writing.
 *
 * ⛔ Issue #184 took that column back. It was `minmax(0, 1fr) 17rem` inside a
 * 52rem page — the reference was taking roughly a third of the width I write in,
 * whether I was reading it or not, and collapsing it did not give the width back
 * because the track stayed. It is now a strip docked to the bottom of the
 * window: out of the layout entirely, one click away, still on the same screen.
 */
export function EditorGuide({ hints }: { hints: UnsupportedHint[] }) {
  const [open, setOpen] = useState(false);
  const entries = referenceEntries();

  /**
   * ⛔ The page has to reserve room for the strip, or it covers the publish
   * buttons — which is the one thing at the bottom of this form.
   *
   * ⚠️ A class on `body`, not an inline style: §2.7 takes `style-src` to
   * `'self'`, and reaching for `body.style` here would be the same mistake as
   * an inline style in a post, arriving from a different direction.
   */
  useEffect(() => {
    document.body.classList.toggle('guide-open', open);
    return () => document.body.classList.remove('guide-open');
  }, [open]);

  return (
    <>
      {/*
        ⛔ The hints stay IN THE FLOW, next to what I am writing, and are not
        part of the strip. They are about what I just typed; a warning docked at
        the bottom of the window behind a toggle is a warning nobody reads.
      */}
      {hints.length > 0 && (
        <div className="msg warn" role="status">
          {hints.map((hint) => (
            <p key={hint.feature}>
              ⚠️ <strong>{hint.feature}</strong> is not supported yet ({hint.when}) — so{' '}
              <code>{hint.sample}</code> will publish exactly as written.
            </p>
          ))}
        </div>
      )}

      <aside className="guide" aria-label="Formatting reference">
        {/*
          ⚠️ The toggle is FIRST in the DOM and sits at the top of the strip. The
          strip is pinned to the bottom, so opening it grows upward over the page
          rather than pushing anything about.
        */}
        <button
          type="button"
          className="guidetoggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span>❓ Formatting reference</span>
          <span aria-hidden="true">{open ? '▼' : '▲'}</span>
        </button>

        {open && (
          <div className="guidebody">
            <h3>While typing</h3>
            <dl>
              {entries.map((entry) => (
                <div key={entry.name} className="refentry">
                  <dt>{entry.label}</dt>
                  <dd className="refshortcut">{entry.shortcut ?? '—'}</dd>
                  {/*
                    ⛔ Rendered inside `.prose`, the same container the editor
                    canvas uses, so these are styled by exactly the rules the
                    canvas is styled by. An example drawn any other way would
                    show an effect the editor does not produce.

                    ⚠️ The html is a constant in reference.ts — never anything a
                    reader or a document supplied — and a test parses every one
                    of them through the editor's own schema.
                  */}
                  {entry.example && (
                    <dd
                      className="prose refexample"
                      aria-hidden="true"
                      dangerouslySetInnerHTML={{ __html: entry.example }}
                    />
                  )}
                </div>
              ))}
            </dl>

            {/*
              ⭐ #231. A crib sheet, because the list above cannot carry this: `inlineMath`
              is ONE schema node whose content is an entire language, so "what can the
              editor do" and "how do I write a formula" are different questions.

              ⛔ The finding was a question — *"how do I type the symbol like alpha?"* —
              after two days of using the editor. It had worked all along, and the only two
              maths examples here were `x^2` and `x^2 + y^2`. ⚠️ `x^2` is the worst possible
              example: it is the one formula you can write knowing no LaTeX at all.

              ⚠️ The latex is shown as TEXT, not rendered. What I need is the thing to type;
              a rendered α tells me nothing about how to get one.
            */}
            <h3>Maths: a backslash, then a name</h3>
            <dl className="mathscrib">
              {MATHS_CRIB.map((entry) => (
                /*
                  ⚠️ `cribentry`, NOT `refentry`. Reusing that class broke a real
                  assertion: a test requires every `.refentry` to carry a rendered
                  `.refexample`, because the list above exists to show an EFFECT and not
                  only a keystroke. These deliberately show the latex to type instead — a
                  rendered α teaches nothing about how to get one — so they are a different
                  kind of row and take a different class rather than weakening that test.
                */
                <div key={entry.latex} className="cribentry">
                  <dt>{entry.label}</dt>
                  <dd className="refshortcut">{entry.latex}</dd>
                </div>
              ))}
            </dl>
            <p className="meta">
              Put any of these between <code>$$</code> for a formula in a line, or{' '}
              <code>$$$</code> for one on its own. Anything LaTeX knows works — these are a
              start, not the list.
            </p>

            <h3>Not available yet</h3>
            <ul>
              {NOT_YET.map((feature) => (
                <li key={feature.feature}>
                  {feature.feature} <span className="meta">({feature.when})</span>
                </li>
              ))}
            </ul>
            <p className="meta">
              ⚠️ This is a WYSIWYG editor with markdown <em>shortcuts</em>, not markdown. Anything
              above that is not listed publishes as the literal text you typed.
            </p>
          </div>
        )}
      </aside>
    </>
  );
}
