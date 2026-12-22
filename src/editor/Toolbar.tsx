'use client';

import type { Editor } from '@tiptap/react';
import { HEADING_LEVELS } from './extensions';
import {
  FONT_SIZES,
  HIGHLIGHT_COLOURS,
  TEXT_ALIGNMENTS,
  TEXT_COLOURS,
} from './styling';
import { CALLOUT_KINDS } from './callout';
import {
  EMOJI_GROUPS,
  PLACEHOLDER_CATEGORIES,
  SKIN_TONES,
  emojiCategories,
  searchEmoji,
  withSkinTone,
} from './emoji';
import type { EmojiCategory, SkinTone } from './emoji';
import type { EmojiRecord } from './emoji-data';
import { useEffect, useRef, useState } from 'react';
import { MATH_CLICK_EVENT } from './math-events';
import {
  IMAGE_CLICK_EVENT,
  IMAGE_SIZES,
  DEFAULT_IMAGE_SIZE,
  IMAGE_ALIGNMENTS,
  DEFAULT_IMAGE_ALIGN,
} from './blog-image';
import { isImageScale, MAX_IMAGE_SCALE, MIN_IMAGE_SCALE } from './image-width';
import type { BlogImageAttrs, ImageClickDetail } from './blog-image';
import { IMAGE_UPLOAD_ERROR_EVENT, uploadErrorMessage, uploadImage } from './upload-image';
import type { ImageUploadErrorDetail } from './upload-image';
import type { MathClickDetail } from './math-events';
import { HIGHLIGHT_LANGUAGES, languageProblem } from '@/render/languages';
// ⛔ From palette, NEVER from palette-url: that module imports node:crypto and
// this file runs in the browser. See palette-url.ts.
import { MAX_FONT_REM, MIN_FONT_REM } from '@/render/palette';

/**
 * ⚠️ Every button reads `editor.isActive(...)` for its pressed state rather
 * than keeping its own. A toolbar with its own idea of what is bold drifts
 * from the document the moment the cursor moves, and the drift is silent.
 */
export function Toolbar({ editor }: { editor: Editor }) {
  const chain = () => editor.chain().focus();

  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      {HEADING_LEVELS.map((level) =>
        button(
          `H${level}`,
          `Heading ${level}`,
          editor.isActive('heading', { level }),
          () => chain().toggleHeading({ level }).run(),
        ),
      )}
      <span className="sep" />
      {button('B', 'Bold', editor.isActive('bold'), () => chain().toggleBold().run())}
      {button('I', 'Italic', editor.isActive('italic'), () => chain().toggleItalic().run())}
      {button('U', 'Underline', editor.isActive('underline'), () => chain().toggleUnderline().run())}
      {button('S', 'Strikethrough', editor.isActive('strike'), () => chain().toggleStrike().run())}
      {button('<>', 'Inline code', editor.isActive('code'), () => chain().toggleCode().run())}
      <span className="sep" />
      {button('• List', 'Bullet list', editor.isActive('bulletList'), () =>
        chain().toggleBulletList().run(),
      )}
      {button('1. List', 'Numbered list', editor.isActive('orderedList'), () =>
        chain().toggleOrderedList().run(),
      )}
      {button('❝', 'Blockquote', editor.isActive('blockquote'), () =>
        chain().toggleBlockquote().run(),
      )}
      {button('{ }', 'Code block', editor.isActive('codeBlock'), () =>
        chain().toggleCodeBlock().run(),
      )}
      <span className="sep" />
      {button('🔗', 'Link', editor.isActive('link'), () => {
        const previous = editor.getAttributes('link').href as string | undefined;
        const href = window.prompt('Link URL', previous ?? 'https://');
        // ⚠️ null means cancelled, '' means "remove the link". Treating both
        // the same silently discards a link the author meant to keep.
        if (href === null) return;
        if (href === '') {
          chain().extendMarkRange('link').unsetLink().run();
          return;
        }
        chain().extendMarkRange('link').setLink({ href }).run();
      })}
      {/*
        ⭐ #245. The typed way to an embed — pasting a url on its own line is the
        other. ⚠️ A url that is not http(s) inserts nothing, said rather than silent.
      */}
      {button('▣', 'Embed a link', editor.isActive('linkEmbed'), () => {
        const url = window.prompt('Link to show as a card (a YouTube link becomes a player)', 'https://');
        if (url === null || url.trim() === '' || url.trim() === 'https://') return;
        if (!chain().insertLinkEmbed(url).run()) window.alert('That is not an http(s) link, so nothing was inserted.');
      })}
      <span className="sep" />
      {TEXT_ALIGNMENTS.map((align) =>
        button(
          align === 'left' ? '⯇' : align === 'center' ? '≡' : '⯈',
          `Align ${align}`,
          editor.isActive({ textAlign: align }),
          () => chain().setTextAlign(align).run(),
        ),
      )}
      <span className="sep" />
      {/*
        ⭐ #149. Swatches AND a colour wheel. The swatches are the colours I
        actually reach for and a wheel is a worse way to pick red for the ninth
        time; the wheel is for the tenth colour, which no list can hold.

        ⛔ The old comment here said a picker "would let me choose a colour the
        page cannot render", and that was true of the fixed table, not of the
        CSP. ADR-0003: the class is derived from the value and the rule is
        generated at publish, so any six-digit hex is renderable and
        `style-src 'self'` never moves.
      */}
      <ColourSwatches
        title="Text colour"
        colours={TEXT_COLOURS}
        current={(editor.getAttributes('textStyle').color as string | undefined) ?? null}
        isActive={(c) => editor.isActive('textStyle', { color: c })}
        apply={(c) => chain().setColor(c).run()}
        clear={() => chain().unsetColor().run()}
      />
      <ColourSwatches
        title="Highlight"
        colours={HIGHLIGHT_COLOURS}
        current={(editor.getAttributes('highlight').color as string | undefined) ?? null}
        isActive={(c) => editor.isActive('highlight', { color: c })}
        apply={(c) => chain().setHighlight({ color: c }).run()}
        clear={() => chain().unsetHighlight().run()}
      />
      <SizeControl editor={editor} />
      <span className="sep" />
      {/* ⭐ #122. A table starts 3x3 WITH a header row - the shape I want nine
          times out of ten, and adding a header afterwards is fiddlier than
          removing one. */}
      {button('▦', 'Insert table', editor.isActive('table'), () =>
        chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
      )}
      {editor.isActive('table') && <TableControls editor={editor} />}
      {button('▾', 'Collapsible section', editor.isActive('details'), () =>
        chain().setDetails().run(),
      )}
      {CALLOUT_KINDS.map((kind) =>
        button(
          kind === 'note' ? 'ⓘ' : kind === 'warning' ? '⚠' : '⛔',
          `Callout: ${kind}`,
          editor.isActive('callout', { kind }),
          () =>
            editor.isActive('callout', { kind })
              ? chain().lift('callout').run()
              : chain().toggleWrap('callout', { kind }).run(),
        ),
      )}
      {/*
        ⭐ #70. Clear formatting. `unsetAllMarks()` alone leaves the BLOCK type
        - a heading stays a heading, which is not what "clear formatting" means
        to anyone who clicks it. clearNodes() is the other half.
      */}
      {button('Tx', 'Clear formatting', false, () =>
        chain().unsetAllMarks().clearNodes().run(),
      )}
      <ImageControls editor={editor} />
      <EmojiPanel editor={editor} />
      {/* ⭐ #123 and #146. ⚠️ The typing shortcuts are $$…$$ for inline maths
          and $$$…$$$ for a block. A SINGLE dollar stays literal text, which is
          precisely what started #69. The editor guide says all three. */}
      <MathControls editor={editor} />
      <span className="sep" />
      {button('↶', 'Undo', false, () => chain().undo().run(), editor.can().undo())}
      {button('↷', 'Redo', false, () => chain().redo().run(), editor.can().redo())}

      {editor.isActive('codeBlock') && <CodeBlockLanguage editor={editor} />}
    </div>
  );
}

/**
 * ⭐ Issue #68. The language could always be set - ```python works and always
 * has - but there was no way to see it and no way to discover it.
 *
 * ⛔ The part that made it a bug rather than a gap: a MISSPELLED language and an
 * UNSUPPORTED one both render as uncoloured text at publish, identically to a
 * block with no language at all. Three different situations, one appearance,
 * and the author cannot tell which happened. So this says so.
 */
function CodeBlockLanguage({ editor }: { editor: Editor }) {
  const current = editor.getAttributes('codeBlock').language as string | null | undefined;
  const problem = languageProblem(current);

  return (
    <>
      <span className="sep" />
      <label className="langlabel" htmlFor="code-language">
        Language
      </label>
      <select
        id="code-language"
        className="lang"
        value={problem === 'unsupported' ? '' : (current ?? '')}
        onChange={(event) => {
          const value = event.target.value;
          editor
            .chain()
            .focus()
            .updateAttributes('codeBlock', { language: value === '' ? null : value })
            .run();
        }}
      >
        <option value="">Plain text</option>
        {/*
          ⚠️ Read from HIGHLIGHT_LANGUAGES, never re-typed. Two lists would
          drift, and the selector would offer something the renderer cannot
          highlight - which is the exact confusion this control exists to end.
        */}
        {HIGHLIGHT_LANGUAGES.map((language) => (
          <option key={language} value={language}>
            {language}
          </option>
        ))}
      </select>

      {problem === 'unsupported' && (
        <span className="langwarn" role="status">
          ⚠️ &ldquo;{current}&rdquo; is not highlighted — it will publish as plain text
        </span>
      )}
    </>
  );
}

/**
 * ⚠️ What the wheel shows when nothing is applied. Mid-grey, so the wheel opens
 * somewhere neutral rather than claiming a colour is set.
 */
const DEFAULT_WHEEL_COLOUR = '#808080';

/**
 * ⭐ #149. Presets, and any size in between.
 *
 * ⛔ The bounds come from the SAME module publish validates against, so the
 * control cannot offer a size the page would reject. A number typed here and a
 * number checked there would be two lists to keep in step, which is the shape of
 * failure this project keeps finding.
 *
 * ⚠️ In rem, so a reader who has set a larger default font still gets larger
 * text. px would override them, which is a decision about someone else's eyes.
 */
function SizeControl({ editor }: { editor: Editor }) {
  const chain = () => editor.chain().focus();
  const current = (editor.getAttributes('textStyle').fontSize as string | undefined) ?? '';
  const custom = current !== '' && !FONT_SIZES.includes(current as (typeof FONT_SIZES)[number]);

  return (
    <span className="tbsize" role="group" aria-label="Text size">
      <select
        aria-label="Text size"
        value={current}
        onChange={(event) => {
          const value = event.target.value;
          if (value === '') chain().unsetFontSize().run();
          else chain().setFontSize(value).run();
        }}
      >
        <option value="">Size</option>
        {FONT_SIZES.map((size) => (
          <option key={size} value={size}>
            {size}
          </option>
        ))}
        {/*
          ⚠️ The current size, when it is not one of the presets. Without this
          the select would show "Size" while a size was applied — a control
          lying about the state of the thing it controls.
        */}
        {custom && (
          <option key={current} value={current}>
            {current}
          </option>
        )}
      </select>

      <input
        type="number"
        className="sizerem"
        aria-label="Text size in rem"
        min={MIN_FONT_REM}
        max={MAX_FONT_REM}
        step={0.05}
        value={current === '' ? '' : Number(current.replace('rem', ''))}
        onChange={(event) => {
          const value = event.target.value;
          if (value === '') {
            chain().unsetFontSize().run();
            return;
          }
          const rem = Number(value);
          // ⛔ Out of range is ignored rather than clamped. Clamping would apply
          // a size I did not ask for; ignoring leaves the one I had.
          if (!Number.isFinite(rem) || rem < MIN_FONT_REM || rem > MAX_FONT_REM) return;
          chain().setFontSize(`${rem}rem`).run();
        }}
      />
    </span>
  );
}

/**
 * A row of fixed colour swatches plus a clear button.
 *
 * ⚠️ The clear button matters as much as the colours. Applying a highlight and
 * being unable to remove it is the kind of thing that makes an editor
 * unpleasant, and it is exactly what Part 9's admin-usability strand is for.
 */
function ColourSwatches({
  title,
  colours,
  current,
  isActive,
  apply,
  clear,
}: {
  title: string;
  colours: readonly string[];
  /** ⚠️ What the wheel opens on, so it starts from the colour already applied. */
  current: string | null;
  isActive: (colour: string) => boolean;
  apply: (colour: string) => void;
  clear: () => void;
}) {
  return (
    <span className="swatches" role="group" aria-label={title}>
      {colours.map((colour) => (
        <button
          key={colour}
          type="button"
          title={`${title} ${colour}`}
          aria-label={`${title} ${colour}`}
          aria-pressed={isActive(colour)}
          className={isActive(colour) ? 'sw on' : 'sw'}
          style={{ backgroundColor: colour }}
          onMouseDown={(event) => {
            event.preventDefault();
            apply(colour);
          }}
        />
      ))}
      {/*
        ⭐ #149. The wheel. A native <input type="color">, which can only ever
        produce a six-digit hex — the exact shape publish accepts, enforced by
        the control rather than by asking me to type carefully.

        ⚠️ It applies as it changes, so dragging is a live preview. Tiptap groups
        transactions a few hundred milliseconds apart, so one drag is one undo.
      */}
      <label className="sw wheel" title={`${title}: any colour`}>
        <span className="visually-hidden">{title}: any colour</span>
        <input
          type="color"
          aria-label={`${title}: any colour`}
          value={current ?? DEFAULT_WHEEL_COLOUR}
          onChange={(event) => apply(event.target.value.toLowerCase())}
        />
      </label>

      <button
        type="button"
        title={`${title}: none`}
        aria-label={`${title}: none`}
        className="sw none"
        onMouseDown={(event) => {
          event.preventDefault();
          clear();
        }}
      >
        ✕
      </button>
    </span>
  );
}

/**
 * Row and column controls, shown only while the cursor is inside a table.
 *
 * ⚠️ Part 9's admin-usability strand in one component: a table I cannot add a
 * row to without looking up a shortcut is a table I will not use. #122 says the
 * acceptance test is editing one at the keyboard, not rendering one.
 */
function TableControls({ editor }: { editor: Editor }) {
  const chain = () => editor.chain().focus();
  const item = (label: string, title: string, run: () => void) => (
    <button
      key={title}
      type="button"
      className="tb"
      title={title}
      aria-label={title}
      onMouseDown={(event) => {
        event.preventDefault();
        run();
      }}
    >
      {label}
    </button>
  );

  return (
    <span className="tablecontrols" role="group" aria-label="Table">
      {item('+Row', 'Add row below', () => chain().addRowAfter().run())}
      {item('−Row', 'Delete row', () => chain().deleteRow().run())}
      {item('+Col', 'Add column after', () => chain().addColumnAfter().run())}
      {item('−Col', 'Delete column', () => chain().deleteColumn().run())}
      {item('✕Table', 'Delete table', () => chain().deleteTable().run())}
    </span>
  );
}

/**
 * The emoji panel (#70, widened in #148).
 *
 * ⛔ Emoji are TEXT. No extension, no node, no schema change, nothing for the
 * sanitiser to allow — inserting one is `insertContent()`. That was true of the
 * curated forty and is still true of all 1,914.
 *
 * ⭐ The full dataset is 118 KB and arrives by a DYNAMIC import, on first open.
 * It is not in the admin page's initial payload, and a reader's browser never
 * sees it at all — the panel is behind a session, on routes guard 2 asserts are
 * refused when logged out.
 *
 * ⚠️ The curated set still shows FIRST, with no load. Opening the panel to a
 * spinner when nine times in ten I want ⭐ or ⚠️ would be a worse panel than the
 * one this replaces.
 */
function EmojiPanel({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [tone, setTone] = useState<SkinTone>(null);
  const [all, setAll] = useState<readonly EmojiRecord[] | null>(null);
  const [categories, setCategories] = useState<EmojiCategory[] | null>(null);
  const [loading, setLoading] = useState(false);
  /**
   * ⭐ #185. Which tab is showing. `null` is the curated set — the first screen,
   * which needs no dataset and is what nine openings in ten want.
   */
  const [category, setCategory] = useState<number | null>(null);

  /**
   * ⚠️ Kicked off by the OPEN, not by an effect and not on mount. A panel I never
   * open must cost nothing, and doing it in the handler means there is no
   * render-then-fetch round trip to reason about.
   */
  function load() {
    if (all || loading) return;
    setLoading(true);
    import('./emoji-data')
      .then((module) => {
        setAll(module.EMOJI);
        // ⚠️ The group NAMES come from the same module as the rows. Reading them
        // from anywhere else would be a second source of truth for an order the
        // generator owns.
        setCategories(emojiCategories(module.EMOJI_GROUPS, module.EMOJI));
      })
      .finally(() => setLoading(false));
  }

  const insert = (emoji: string) => {
    editor.chain().focus().insertContent(emoji).run();
    setOpen(false);
  };

  const results = all && query.trim() !== '' ? searchEmoji(all, query).slice(0, 120) : null;
  /**
   * ⚠️ Search wins over the tab, and searches EVERYTHING — not within the
   * selected category. That is what a phone keyboard does, and a search that
   * quietly excluded eight categories would look like an emoji that does not
   * exist.
   */
  const shown = categories?.find((tab) => tab.index === category) ?? null;

  return (
    <span className="emojipanel">
      <button
        type="button"
        className={open ? 'tb on' : 'tb'}
        title="Emoji"
        aria-label="Emoji"
        aria-expanded={open}
        onMouseDown={(event) => {
          event.preventDefault();
          if (!open) load();
          setOpen(!open);
        }}
      >
        🙂
      </button>
      {open && (
        <span className="emojigrid" role="group" aria-label="Emoji">
          <span className="emojisearch">
            <label className="visually-hidden" htmlFor="emoji-search">
              Search emoji by name
            </label>
            <input
              id="emoji-search"
              type="search"
              value={query}
              placeholder={all ? `Search ${all.length} emoji…` : 'Loading the full set…'}
              onChange={(event) => setQuery(event.target.value)}
            />
          </span>

          {/*
            ⭐ #185. The categories, along the top, the way a phone keyboard has
            them. ⭐ is the curated first screen and is always reachable; the
            rest need the dataset, which the open already started loading.

            ⚠️ Disabled rather than hidden while it loads: tabs that appear a
            moment after the panel opens move everything under the pointer.
          */}
          <span className="emojicats" role="group" aria-label="Emoji category">
            <button
              type="button"
              className={category === null ? 'cat on' : 'cat'}
              title="The ones I reach for"
              aria-label="Category: the ones I reach for"
              aria-pressed={category === null}
              onMouseDown={(event) => {
                event.preventDefault();
                setCategory(null);
              }}
            >
              ⭐
            </button>
            {(categories ?? PLACEHOLDER_CATEGORIES).map((tab) => (
              <button
                key={tab.label}
                type="button"
                className={category === tab.index ? 'cat on' : 'cat'}
                title={tab.label}
                aria-label={`Category: ${tab.label}`}
                aria-pressed={category === tab.index}
                disabled={categories === null}
                onMouseDown={(event) => {
                  event.preventDefault();
                  setCategory(tab.index);
                }}
              >
                {tab.icon}
              </button>
            ))}
          </span>

          {/* ⚠️ Shown always, because it changes what the buttons below insert. */}
          <span className="emojitones" role="group" aria-label="Skin tone">
            {SKIN_TONES.map((option) => (
              <button
                key={option.label}
                type="button"
                className={tone === option.modifier ? 'tone on' : 'tone'}
                title={option.label}
                aria-label={`Skin tone: ${option.label}`}
                aria-pressed={tone === option.modifier}
                onMouseDown={(event) => {
                  event.preventDefault();
                  setTone(option.modifier);
                }}
              >
                {withSkinTone('✋', option.modifier)}
              </button>
            ))}
          </span>

          {results ? (
            <span className="emojigroup">
              <span className="emojilabel">
                {results.length === 0 ? 'Nothing matches that' : `${results.length} found`}
              </span>
              {results.map((row) => {
                const emoji = row.t ? withSkinTone(row.e, tone) : row.e;
                return (
                  <button
                    key={row.e}
                    type="button"
                    className="em"
                    title={row.n}
                    aria-label={`Insert ${row.n}`}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      insert(emoji);
                    }}
                  >
                    {emoji}
                  </button>
                );
              })}
            </span>
          ) : shown ? (
            <span className="emojigroup">
              <span className="emojilabel">
                {shown.label} — {shown.rows.length}
              </span>
              {shown.rows.map((row) => {
                const emoji = row.t ? withSkinTone(row.e, tone) : row.e;
                return (
                  <button
                    key={row.e}
                    type="button"
                    className="em"
                    title={row.n}
                    aria-label={`Insert ${row.n}`}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      insert(emoji);
                    }}
                  >
                    {emoji}
                  </button>
                );
              })}
            </span>
          ) : (
            EMOJI_GROUPS.map((group) => (
              <span key={group.label} className="emojigroup">
                <span className="emojilabel">{group.label}</span>
                {group.emoji.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="em"
                    title={emoji}
                    aria-label={`Insert ${emoji}`}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      insert(emoji);
                    }}
                  >
                    {emoji}
                  </button>
                ))}
              </span>
            ))
          )}

          <span className="emojihint">
            {results
              ? 'Type fewer words to widen the search.'
              : shown
                ? 'Search looks through every category, not just this one.'
                : all
                  ? `Pick a category above, or search all ${all.length} by name.`
                  : 'The ones I reach for. The full set is loading…'}
          </span>
        </span>
      )}
    </span>
  );
}


/**
 * Maths: insert, and edit in place. #146.
 *
 * ⛔ This replaces a `window.prompt`. A prompt cannot show me the formula while
 * I type it, cannot be reopened on an existing one, and offered only a BLOCK -
 * so inline maths existed, worked, and had no button. Both are here now.
 *
 * ⚠️ Editing used to mean deleting and retyping. Both nodes are `atom: true`, so
 * a backspace takes the whole formula and there was no way back into it. The
 * node views now dispatch a click event (math-events.ts) and this listens.
 */
function MathControls({ editor }: { editor: Editor }) {
  const [draft, setDraft] = useState<
    { kind: 'inlineMath' | 'blockMath'; latex: string; pos: number | null } | null
  >(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const onClick = (event: Event) => {
      const detail = (event as CustomEvent<MathClickDetail>).detail;
      setDraft({ kind: detail.kind, latex: detail.latex, pos: detail.pos });
    };
    document.addEventListener(MATH_CLICK_EVENT, onClick);
    return () => document.removeEventListener(MATH_CLICK_EVENT, onClick);
  }, []);

  // ⚠️ Focus AFTER the panel exists, or the caret lands nowhere and I start
  // typing into the document instead of the formula.
  useEffect(() => {
    if (draft) input.current?.focus();
  }, [draft]);

  const close = () => setDraft(null);

  function commit() {
    if (!draft) return;
    const latex = draft.latex.trim();
    const chain = editor.chain().focus();

    if (draft.pos === null) {
      if (latex === '') return close();
      if (draft.kind === 'inlineMath') chain.insertInlineMath({ latex }).run();
      else chain.insertBlockMath({ latex }).run();
      return close();
    }

    /**
     * ⛔ An EMPTY formula deletes the node rather than leaving an empty one
     * behind. A blank `<math>` is invisible, unselectable and impossible to get
     * rid of - which is the shape of the problem this issue is about.
     */
    if (latex === '') {
      if (draft.kind === 'inlineMath') chain.deleteInlineMath({ pos: draft.pos }).run();
      else chain.deleteBlockMath({ pos: draft.pos }).run();
      return close();
    }

    if (draft.kind === 'inlineMath') chain.updateInlineMath({ latex, pos: draft.pos }).run();
    else chain.updateBlockMath({ latex, pos: draft.pos }).run();
    close();
  }

  return (
    <span className="mathpanel">
      {button('∑', 'Inline maths', editor.isActive('inlineMath'), () =>
        setDraft({ kind: 'inlineMath', latex: '', pos: null }),
      )}
      {button('∑▭', 'Maths block', editor.isActive('blockMath'), () =>
        setDraft({ kind: 'blockMath', latex: '', pos: null }),
      )}

      {draft && (
        <span className="mathform" role="group" aria-label="LaTeX">
          <label htmlFor="latex">
            {draft.pos === null ? 'New' : 'Edit'}{' '}
            {draft.kind === 'inlineMath' ? 'inline maths' : 'maths block'}
          </label>
          <textarea
            id="latex"
            ref={input}
            rows={2}
            spellCheck={false}
            value={draft.latex}
            placeholder="x^2 + \\frac{1}{2}"
            onChange={(event) => setDraft({ ...draft, latex: event.target.value })}
            // ⚠️ Enter commits, Shift+Enter is a newline - LaTeX spans lines.
            // Escape closes without touching the document.
            onKeyDown={(event) => {
              if (event.key === 'Escape') { event.preventDefault(); close(); }
              if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); commit(); }
            }}
          />
          <span className="row">
            <button type="button" className="tb on" onMouseDown={(e) => { e.preventDefault(); commit(); }}>
              {draft.pos === null ? 'Insert' : 'Update'}
            </button>
            <button type="button" className="tb" onMouseDown={(e) => { e.preventDefault(); close(); }}>
              Cancel
            </button>
          </span>
          <span className="mathhint">
            {draft.pos === null
              ? 'Or type $$x^2$$ inline, or $$$x^2$$$ on its own line.'
              : 'Clear the box and update to remove this formula.'}
          </span>
        </span>
      )}
    </span>
  );
}

/**
 * ⚠️ The same button shape the main toolbar uses, hoisted so MathControls can
 * use it too. onMouseDown + preventDefault, not onClick: clicking a <button>
 * blurs the editor first, and the command then applies to a selection that no
 * longer exists.
 */
function button(
  label: string,
  title: string,
  isActive: boolean,
  run: () => void,
  enabled = true,
) {
  return (
    <button
      key={title}
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={isActive}
      className={isActive ? 'tb on' : 'tb'}
      disabled={!enabled}
      onMouseDown={(event) => {
        event.preventDefault();
        run();
      }}
    >
      {label}
    </button>
  );
}

/**
 * ⭐ #354. The picture's width: a slider, and a number for when I know what I want. The
 * handle on the picture is the third way, and moves both of these.
 */
function ImageWidth({ attrs, onChange }: { attrs: BlogImageAttrs; onChange: (scale: number) => void }) {
  const scale = attrs.scale ?? (attrs.size === 'inline' ? 50 : MAX_IMAGE_SCALE);
  // ⚠️ What is being typed. "3" on the way to "35" is not a width yet, and snapping it
  // to 10 would make 35 impossible to type.
  const [typing, setTyping] = useState<string | null>(null);

  return (
    <>
      <label htmlFor="image-width">Width — percent of the text, or drag the blue handle</label>
      <span className="widthrow">
        <input
          type="range"
          aria-label="Width"
          min={MIN_IMAGE_SCALE}
          max={MAX_IMAGE_SCALE}
          value={scale}
          onChange={(event) => onChange(Number(event.target.value))}
        />
        <input
          id="image-width"
          type="number"
          min={MIN_IMAGE_SCALE}
          max={MAX_IMAGE_SCALE}
          value={typing ?? String(scale)}
          onChange={(event) => {
            setTyping(event.target.value);
            const next = Number(event.target.value);
            if (isImageScale(next)) onChange(next);
          }}
          onBlur={() => setTyping(null)}
        />
      </span>
    </>
  );
}

/**
 * Images: upload one, and edit the one that is selected. #112.
 *
 * ⛔ The bytes never pass through the container. `uploadImage` mints a presigned
 * PUT, sends the file STRAIGHT to R2, then asks the server to make the variants
 * — see upload-image.ts and §2.4's 384 MB ceiling.
 *
 * ⚠️ Editing is reached by CLICKING the image, via a DOM event, for the same
 * reason the maths panel is: the node lives in the shared schema module and must
 * not import React.
 */
function ImageControls({ editor }: { editor: Editor }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ pos: number; attrs: BlogImageAttrs } | null>(null);

  useEffect(() => {
    const onClick = (event: Event) => {
      setSelected((event as CustomEvent<ImageClickDetail>).detail);
    };
    document.addEventListener(IMAGE_CLICK_EVENT, onClick);
    return () => document.removeEventListener(IMAGE_CLICK_EVENT, onClick);
  }, []);

  /**
   * ⭐ #180. A DROP that fails reports here too.
   *
   * ⛔ The drop handler has no way into React state, and throwing would only
   * make an unhandled promise rejection nobody reads — measured, see the catch
   * in image-drop.ts. So it announces the failure and this listens. Same bridge
   * as the click above, for the same reason.
   */
  useEffect(() => {
    const onUploadError = (event: Event) => {
      setError((event as CustomEvent<ImageUploadErrorDetail>).detail.message);
    };
    document.addEventListener(IMAGE_UPLOAD_ERROR_EVENT, onUploadError);
    return () => document.removeEventListener(IMAGE_UPLOAD_ERROR_EVENT, onUploadError);
  }, []);

  async function insert(file: File) {
    setError(null);
    setBusy(true);
    try {
      const uploaded = await uploadImage(file);
      editor
        .chain()
        .focus()
        .insertContent({
          type: 'blogImage',
          attrs: { ...uploaded, alt: '', caption: '', size: DEFAULT_IMAGE_SIZE },
        })
        .run();
    } catch (caught) {
      // ⚠️ One wording for both paths, and it lives beside UploadFailed so it
      // cannot drift from the steps it names. See upload-image.ts.
      setError(uploadErrorMessage(caught, file));
    } finally {
      setBusy(false);
    }
  }

  /**
   * ⛔ #201. NO `.focus()` AND NO `setNodeSelection()` HERE, and the reason is
   * WHEN this runs: on every keystroke in the alt and caption fields.
   *
   * `chain().focus().setNodeSelection(pos)` hands focus back to the canvas and
   * leaves the image as a NodeSelection. The input loses focus after the first
   * character, so the SECOND character is typed into the canvas — where one
   * character over a NodeSelection REPLACES the selected node. Typing a caption
   * deleted the image.
   *
   * ⭐ Measured, not reasoned: with that selection in place a single character
   * through ProseMirror's own `handleTextInput` turns the figure into a
   * paragraph. editor-image-caption.test.tsx asserts it, because it is the
   * premise the rest of this comment rests on.
   *
   * ⚠️ The maths panel makes the identical call and is CORRECT, because it
   * applies on commit rather than on change. Copying a call from a working panel
   * is not copying its behaviour.
   *
   * So the attributes are written at a POSITION instead: `setNodeMarkup` touches
   * neither focus nor the selection. ⚠️ It replaces the whole attribute set
   * rather than merging, which is why the merged `attrs` goes in and not `patch`.
   */
  function update(patch: Partial<BlogImageAttrs>) {
    if (!selected) return;
    const attrs = { ...selected.attrs, ...patch };
    editor
      .chain()
      .command(({ tr }) => {
        /**
         * ⚠️ `pos` was read when the image was clicked and the document has been
         * edited since if anything above it changed. Writing this attribute set
         * over whatever happens to be at a stale position would corrupt another
         * node, so it refuses instead.
         */
        if (tr.doc.nodeAt(selected.pos)?.type.name !== 'blogImage') return false;
        tr.setNodeMarkup(selected.pos, undefined, attrs);
        return true;
      })
      .run();
    setSelected({ ...selected, attrs });
  }

  return (
    <span className="imagepanel">
      {/*
        ⭐ A LABEL wrapping a hidden input, not a button that clicks a ref.
        Native, keyboard-reachable, and it needs no ref at all — `react-hooks`
        was right to object to reaching into one from a callback it could not
        see was a handler.
      */}
      <label className={busy ? 'tb on imagepick' : 'tb imagepick'} title="Insert image">
        {busy ? '…' : '🖼'}
        <input
          type="file"
          /**
           * ⚠️ The NAME goes on the input, not on the label. The input is the
           * control a screen reader lands on, and every other button in this
           * toolbar carries its own aria-label — a wrapping label's text would
           * work too, but not consistently with the rest.
           */
          aria-label="Insert image"
          accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
          className="visually-hidden"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            // ⚠️ Cleared so picking the SAME file twice still fires a change.
            event.target.value = '';
            if (file) void insert(file);
          }}
        />
      </label>

      {error && (
        <span className="msg err inline" role="status">
          {error}
        </span>
      )}

      {selected && (
        <span className="imageform" role="group" aria-label="Image">
          <label htmlFor="image-alt">Alt text — what it shows, for a reader who cannot see it</label>
          <input
            id="image-alt"
            type="text"
            value={selected.attrs.alt}
            onChange={(event) => update({ alt: event.target.value })}
          />

          <label htmlFor="image-caption">Caption — shown under the image, and searchable</label>
          <input
            id="image-caption"
            type="text"
            value={selected.attrs.caption}
            onChange={(event) => update({ caption: event.target.value })}
          />

          {/*
            ⭐ #214. Alignment, on its own row above the size row.

            ⚠️ The hint says WHEN it does anything, because the honest answer is
            "only at inline width" - a full or wide image fills the column and there
            is no spare room for a margin to push it into. Without that sentence this
            reads as a broken control.
          */}
          <span className="row">
            {IMAGE_ALIGNMENTS.map((align) =>
              button(
                align,
                `Align: ${align}`,
                (selected.attrs.align ?? DEFAULT_IMAGE_ALIGN) === align,
                () => update({ align }),
              ),
            )}
          </span>
          <span className="mathhint">
            ⚠️ Alignment shows on a picture <strong>narrower than the text</strong>. A full or
            wide one already fills the column.
          </span>

          <ImageWidth
            key={selected.pos}
            attrs={selected.attrs}
            onChange={(scale) => update({ scale })}
          />

          <span className="row">
            {IMAGE_SIZES.map((size) =>
              button(size, `Width: ${size}`, selected.attrs.scale == null && selected.attrs.size === size, () => update({ size, scale: null })),
            )}
            <button
              type="button"
              className="tb"
              onMouseDown={(event) => {
                event.preventDefault();
                editor.chain().focus().setNodeSelection(selected.pos).deleteSelection().run();
                setSelected(null);
              }}
            >
              Remove
            </button>
            <button
              type="button"
              className="tb"
              onMouseDown={(event) => {
                event.preventDefault();
                setSelected(null);
              }}
            >
              Done
            </button>
          </span>
          {/* ⚠️ Says which is which. Alt and caption are not interchangeable and
              using one for the other is the commonest accessibility mistake. */}
          <span className="mathhint">
            ⚠️ Alt text is not a caption. A reader sees the caption; a screen reader
            reads the alt.
          </span>
        </span>
      )}
    </span>
  );
}
