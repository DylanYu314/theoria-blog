'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { previewAction } from '@/app/(admin)/admin/(signed-in)/posts/actions';
import { previewDocument } from './preview-document';
import type { PreviewTheme } from './preview-document';

/**
 * ⭐ What publishing will actually store, rendered by the function that stores
 * it, and styled by the stylesheet a reader gets. Issues #69 and #141.
 *
 * ⚠️ Not a live preview pane. The editor already IS the preview — that is what
 * WYSIWYG means, and a second panel showing the same thing twice would paper
 * over the real problem rather than fix it.
 *
 * What the editor CANNOT show is what publish-time rendering changes: Shiki
 * highlighting, sanitisation, inline styles becoming classes, the anchors the
 * table of contents will use. That is what this is for, and it is why it runs
 * once on demand rather than on every keystroke.
 */
type Result = Awaited<ReturnType<typeof previewAction>>;

export function PublishedPreview({ docJson, lang }: { docJson: () => string; lang?: string }) {
  const [result, setResult] = useState<Result | null>(null);
  const [pending, startTransition] = useTransition();
  /**
   * ⭐ #233, A5. Which theme the preview is showing.
   *
   * ⚠️ NOT remembered between previews, deliberately. It is a thing I flick while
   * checking one post, not a preference — and a remembered setting would mean
   * opening the preview in dark weeks later and forgetting why the page looks
   * like that.
   */
  const [theme, setTheme] = useState<PreviewTheme>('light');

  return (
    <section className="preview">
      <button
        type="button"
        className="secondary"
        disabled={pending}
        onClick={() => {
          setResult(null);
          startTransition(async () => setResult(await previewAction(docJson()).catch((): Result => ({ ok: false, error: 'the server did not answer' }))));
        }}
      >
        {pending ? 'Rendering…' : 'View as published'}
      </button>

      {result?.ok === false && (
        <div className="msg err">
          {/*
            ⭐ A rejection here is worth more than a successful preview: it is
            the same rejection publishing would give, found before pressing
            Publish rather than after.
          */}
          <strong>This would not publish.</strong> {result.error}
          {result.reason && <> ({result.reason})</>}
        </div>
      )}

      {result?.ok === true && (
        <>
          <p className="meta">
            {result.wordCount} words · {Math.max(1, Math.round(result.readingSeconds / 60))} min
            read · {result.headings} heading{result.headings === 1 ? '' : 's'} in the contents
          </p>
          {/*
            ⭐ #233, A5. The published page has a dark theme, so the screen whose job
            is showing me the published page has to be able to show it.

            ⚠️ Before this the iframe simply inherited my operating system's setting,
            so on a light machine there was no way to see the dark half at all — which
            is the real reason the preview showed one theme, not the missing dark
            ADMIN_CSS the ADR blamed.
          */}
          <div className="row previewtheme" role="group" aria-label="Preview theme">
            {(['light', 'dark'] as const).map((option) => (
              <button
                key={option}
                type="button"
                className={theme === option ? 'tb on' : 'tb'}
                aria-pressed={theme === option}
                onMouseDown={(event) => {
                  // ⚠️ mousedown and preventDefault, like every other toolbar control:
                  // the editor must not lose its selection to a preview button.
                  event.preventDefault();
                  setTheme(option);
                }}
              >
                {option === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </div>
          <PreviewFrame
            html={result.html}
            styleHref={result.styleHref}
            paletteCss={result.paletteCss}
            theme={theme}
            lang={lang}
          />
        </>
      )}
    </section>
  );
}

/**
 * ⛔ AN IFRAME, and not a <div> on the page.
 *
 * #141: this used to render the published html into `<div class="prose">` on an
 * admin page that loads none of the published css, so the one screen whose job
 * is "what will this look like" showed something else. I centred a paragraph and
 * it rendered left, because `publish.ts` writes `class="ta-center"` and the
 * admin page has no rule for it. The maths on the line above centred anyway,
 * because block MathML centres itself with no css at all — which is why it read
 * as alignment being randomly broken rather than as a missing stylesheet.
 *
 * ⚠️ The obvious fix — import the public stylesheet into the admin pages — is
 * wrong twice over. It styles bare `body`, `h1` and `a`, which the admin UI also
 * uses, so it would restyle the editor around it; and Next's own docs warn that
 * global css is NOT removed when navigating between routes, so it would follow
 * me to every other admin page for the rest of the session.
 *
 * An iframe is a separate document. Nothing leaks either way.
 *
 * The frame is sized to its content.
 *
 * ⚠️ An iframe has a fixed default height and does not grow, so without this a
 * long post is previewed through a 150px slot — which would trade one invisible
 * preview for another.
 *
 * `srcdoc` makes the frame same-origin, so measuring its document is allowed.
 */
export function PreviewFrame({
  html,
  styleHref,
  paletteCss,
  theme,
  lang,
}: {
  html: string;
  styleHref: string;
  paletteCss: string;
  theme: PreviewTheme;
  /** ⭐ #347. A Chinese page set as English gets the wrong shapes for some characters. */
  lang?: string;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(240);

  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;

    const observer = new ResizeObserver(() => {
      const body = frame.contentDocument?.body;
      if (body) setHeight(body.scrollHeight);
    });

    /**
     * ⚠️ Measuring once on load is not enough, and measuring before load is
     * measuring nothing: `srcdoc` parses asynchronously, so the body does not
     * exist yet when this effect first runs, and the stylesheet lands later
     * still — each arrival changes the height.
     *
     * So the observer is attached ON load, to a body that exists by then, and it
     * keeps reporting as the css applies.
     */
    const onLoad = () => {
      const body = frame.contentDocument?.body;
      if (!body) return;
      setHeight(body.scrollHeight);
      observer.observe(body);
    };

    frame.addEventListener('load', onLoad);
    // Already loaded when the effect runs (a re-render with the same frame).
    if (frame.contentDocument?.readyState === 'complete') onLoad();

    return () => {
      frame.removeEventListener('load', onLoad);
      observer.disconnect();
    };
  }, [html, styleHref, paletteCss]);

  return (
    <iframe
      ref={ref}
      className="preview-body"
      title="What this looks like when published"
      srcDoc={previewDocument(html, styleHref, paletteCss, theme, lang)}
      style={{ height: `${height}px` }}
    />
  );
}
