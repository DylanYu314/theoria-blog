// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { editorExtensions } from '../src/editor/extensions';
import { EDITOR_ATTRIBUTES } from '../src/editor/editor-props';
import { referenceEntries } from '../src/editor/reference';
import { MATH_CLICK_EVENT } from '../src/editor/math-events';
import type { MathClickDetail } from '../src/editor/math-events';
import { renderPost } from '../src/render/publish';

/**
 * ⭐ Issue #146. Editing a formula meant deleting it and retyping; there was no
 * inline-maths button at all; and the formatting reference said the block
 * shortcut was "the toolbar" when `$$$x^2$$$` had worked all along.
 *
 * ⛔ The shortcuts are driven as TYPING, character by character, through
 * ProseMirror's own `handleTextInput`. An input rule is a reaction to typing,
 * and a document built by hand never touches it.
 *
 * ⚠️ What that does and does not prove, measured rather than assumed. I disabled
 * `handleTextInput` to watch both typing tests fail, and only the BLOCK one did.
 * Tiptap's input-rules plugin also runs from `appendTransaction`, so the inline
 * rule fires on plain inserted text as well — that test would pass by either
 * route. The block rule genuinely needs the typing path.
 *
 * ⚠️ The fallback below is a raw `tr.insertText` for the same reason: with
 * `insertContent` as the fallback, which applies input rules itself, even the
 * block test passed with the typing path switched off. The fallback was doing
 * the work I was crediting to the mechanism under test.
 */

function makeEditor(): Editor {
  const element = document.createElement('div');
  document.body.appendChild(element);
  return new Editor({
    element,
    extensions: editorExtensions,
    content: '<p></p>',
    editorProps: { attributes: { ...EDITOR_ATTRIBUTES } },
  });
}

/** Types `text` one character at a time, letting input rules fire. */
function type(editor: Editor, text: string): void {
  for (const character of text) {
    const { from, to } = editor.state.selection;
    // ⚠️ The fifth argument is ProseMirror's default-behaviour callback. It is
    // required by the type and unused by the input-rules plugin, which either
    // handles the text itself or returns false.
    const handled = editor.view.someProp('handleTextInput', (fn) =>
      fn(editor.view, from, to, character, () => editor.state.tr),
    );
    /**
     * ⛔ A RAW transaction, not `insertContent`. Tiptap's insertContent applies
     * input rules itself, so with it as the fallback the inline test still
     * passed when I disabled `handleTextInput` to check — the fallback was
     * doing the work I was crediting to the typing path. `tr.insertText` puts
     * the character in and nothing else.
     */
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(character));
  }
}

const nodeNamesIn = (editor: Editor): string[] => {
  const names: string[] = [];
  editor.state.doc.descendants((node) => {
    names.push(node.type.name);
    return true;
  });
  return names;
};

const latexIn = (editor: Editor, name: string): string | undefined => {
  let found: string | undefined;
  editor.state.doc.descendants((node) => {
    if (node.type.name === name) found = String(node.attrs.latex ?? '');
    return true;
  });
  return found;
};

describe('the shortcuts the reference promises actually work', () => {
  /**
   * ⭐ The shortcut is read FROM the reference and typed, so the document and
   * the behaviour cannot disagree. That is the whole of this issue: the
   * reference said "the toolbar" for a block while `$$$x^2$$$` had worked all
   * along, and a test that only checked the string was non-empty passed happily.
   */
  const shortcutFor = (label: string): string => {
    const entry = referenceEntries().find((e) => e.label === label);
    expect(entry, `no reference entry called "${label}"`).toBeDefined();
    expect(entry!.shortcut, `"${label}" documents no shortcut`).toBeTruthy();
    return entry!.shortcut!;
  };

  it('⛔ the control - the documented shortcuts are the ones being typed', () => {
    // If these stop being real LaTeX-in-dollars, the two tests below are typing
    // prose and asserting nothing.
    expect(shortcutFor('Maths, inline')).toMatch(/^\$\$[^$]+\$\$$/);
    expect(shortcutFor('Maths block')).toMatch(/^\$\$\$[^$]+\$\$\$$/);
  });

  /**
   * ⚠️ The expected latex is DERIVED from the documented shortcut by stripping its
   * dollars, rather than hard-coded. It was `'x^2'`, and #231 changed the documented
   * shortcut to `$$\alpha$$` — so the literal had to be edited in lockstep or these two
   * tests would fail for a reason that had nothing to do with the editor.
   *
   * ⛔ This is NOT the tautology I hit in #235, where a test derived its expectation from
   * the same flag the code read. Here the thing under test is the EDITOR's input rule: the
   * input is the documented string, the expectation is a trivial independent transform of
   * it, and the actual value is whatever ProseMirror produced. A mis-parsed rule still
   * fails.
   */
  const latexOf = (shortcut: string): string => shortcut.replace(/^\$+|\$+$/g, '');

  it('typing the documented inline shortcut makes an inline maths node', () => {
    const editor = makeEditor();
    const shortcut = shortcutFor('Maths, inline');
    type(editor, shortcut);
    expect(nodeNamesIn(editor)).toContain('inlineMath');
    expect(latexIn(editor, 'inlineMath')).toBe(latexOf(shortcut));
  });

  it('typing the documented block shortcut makes a maths block', () => {
    const editor = makeEditor();
    const shortcut = shortcutFor('Maths block');
    type(editor, shortcut);
    expect(nodeNamesIn(editor)).toContain('blockMath');
    expect(latexIn(editor, 'blockMath')).toBe(latexOf(shortcut));
  });

  /**
   * ⭐ The control for latexOf: it must actually strip something, and must not strip a
   * dollar from the middle of a formula.
   */
  it('⛔ the control - latexOf strips the delimiters and nothing else', () => {
    expect(latexOf('$$\\alpha$$')).toBe('\\alpha');
    expect(latexOf('$$$\\sum_{i=1}^{n} a_i$$$')).toBe('\\sum_{i=1}^{n} a_i');
    expect(latexOf('$$a$$')).not.toBe('$$a$$');
  });

  /**
   * ⛔ THE CONTROL THAT STARTED #69. A SINGLE dollar must stay literal text.
   * Without this, a rule loose enough to swallow `$5 and $6` in a sentence would
   * pass both tests above.
   */
  it('and a single dollar stays literal text', () => {
    const editor = makeEditor();
    type(editor, 'it cost $5 and $6');
    expect(nodeNamesIn(editor)).not.toContain('inlineMath');
    expect(nodeNamesIn(editor)).not.toContain('blockMath');
    expect(editor.getText()).toContain('$5 and $6');
  });
});

describe('a formula can be changed without being retyped', () => {
  /**
   * ⭐ Drive the whole chain and assert on the LAST stage. Asserting the node
   * attribute changed tests the part, not the pipeline — which is how a correct
   * mapping function once sat behind a sanitiser that deleted its output.
   */
  it('an edit reaches the published html', async () => {
    const editor = makeEditor();
    editor.commands.insertBlockMath({ latex: 'x^2' });

    let position = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'blockMath') position = pos;
      return true;
    });
    expect(position, 'no blockMath node to edit').toBeGreaterThanOrEqual(0);

    editor.commands.updateBlockMath({ latex: 'y^3', pos: position });
    expect(latexIn(editor, 'blockMath')).toBe('y^3');

    const rendered = await renderPost(editor.getJSON());
    expect(rendered.html).toContain('y');
    expect(rendered.html).toContain('<math');
    // ⚠️ The old formula must be GONE from the output, not merely outnumbered.
    expect(rendered.html).not.toContain('>x^2<');
  });

  /** ⛔ Clearing the box removes the node rather than leaving an invisible one. */
  it('an emptied formula is deleted, not left blank', () => {
    const editor = makeEditor();
    editor.commands.insertBlockMath({ latex: 'x^2' });
    let position = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'blockMath') position = pos;
      return true;
    });
    editor.commands.deleteBlockMath({ pos: position });
    expect(nodeNamesIn(editor)).not.toContain('blockMath');
  });
});

describe('clicking a formula is what opens it', () => {
  /**
   * ⛔ The bridge between the node view and the toolbar. Without it there is no
   * way back into a formula at all: both nodes are atoms, so a backspace takes
   * the whole thing and nothing reopens it.
   *
   * ⚠️ Called through the extension's CONFIGURED option, not through a copy of
   * the function — the wiring is the part that was missing.
   */
  it.each(['inlineMath', 'blockMath'] as const)('%s announces the click', (name) => {
    const extension = editorExtensions.find((e) => e.name === name);
    const onClick = (extension as unknown as { options: { onClick?: (n: unknown, p: number) => void } })
      .options.onClick;
    expect(onClick, `${name} has no onClick, so it cannot be opened`).toBeTypeOf('function');

    const seen: MathClickDetail[] = [];
    const listener = (event: Event) => seen.push((event as CustomEvent<MathClickDetail>).detail);
    document.addEventListener(MATH_CLICK_EVENT, listener);
    onClick!({ attrs: { latex: 'a+b' } }, 7);
    document.removeEventListener(MATH_CLICK_EVENT, listener);

    expect(seen).toEqual([{ kind: name, latex: 'a+b', pos: 7 }]);
  });
});
