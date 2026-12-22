import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findUnsupported, HINTABLE_FEATURES } from '../src/editor/unsupported';
import { referenceEntries, schemaNames, undocumentedNames, NOT_YET } from '../src/editor/reference';
import { markNames, nodeNames } from '../src/editor/extensions';

/**
 * ⭐ Issue #69. I typed `$x^2 = y$`, got the literal text back, and asked
 * whether this was markdown at all.
 *
 * The editor was silently lossy: it accepted input it would never render and
 * said nothing, so "unsupported", "typo" and "will appear at publish" were
 * indistinguishable.
 */

// ---------------------------------------------------------------------------
// Hints
// ---------------------------------------------------------------------------

describe('findUnsupported', () => {
  it('⛔ spots the exact thing that started this', () => {
    const hints = findUnsupported('the formula $x^2 = y$ is simple');
    expect(hints).toHaveLength(1);
    expect(hints[0]!.feature).toBe('maths');
    /**
     * ⭐ #123. Maths now EXISTS - but its input rule is `$$…$$`, and a single
     * `$x$` still yields literal text. So the hint had to change from "coming
     * in Phase 2" to how to actually do it, or it would have become actively
     * misleading about a feature that had shipped.
     *
     * ⛔ The hint must still FIRE on this input. That is the whole of #69: the
     * editor saying what it will and will not do with what I typed.
     */
    expect(hints[0]!.when).toContain('$$');
  });

  /**
   * ⛔ THE CONTROL, and the more important half. A hint that fires on ordinary
   * prose trains me to ignore hints, and then the real one goes unread too.
   */
  it('⛔ stays silent on ordinary writing', () => {
    for (const text of [
      'it cost $5 and then $10 more',
      'a plain paragraph with nothing special in it',
      'use the | character in a sentence',
      'a == b is a comparison',
      'see [the docs](https://example.com) for more',
      '',
    ]) {
      expect(findUnsupported(text), JSON.stringify(text)).toEqual([]);
    }
  });

  it('spots images, highlighting and footnotes', () => {
    expect(findUnsupported('![a picture](https://x/y.png)')[0]!.feature).toBe('images');
    expect(findUnsupported('this is ==important== text')[0]!.feature).toBe('highlighting');
    expect(findUnsupported('a claim[^1] with a note')[0]!.feature).toBe('footnotes');
  });

  it('spots a real markdown table, not a stray pipe', () => {
    const table = '| a | b |\n| --- | --- |\n| 1 | 2 |';
    expect(findUnsupported(table)[0]!.feature).toBe('tables');
    expect(findUnsupported('either a | b, whichever')).toEqual([]);
  });

  it('says WHEN, so "not yet" is distinguishable from "never"', () => {
    // ⚠️ Without this a hint reads as a refusal, and I would go looking for the
    // right syntax rather than waiting for Phase 2.
    // ⚠️ Two different kinds of answer, and both must be distinguishable from
    // a refusal: one says how to do it, the other says it is never coming.
    expect(findUnsupported('$x$')[0]!.when).toContain('$$');
    expect(findUnsupported('a[^1]')[0]!.when).toBe('not planned');
  });

  it('reports each feature once, however many times it appears', () => {
    expect(findUnsupported('$a$ and $b$ and $c$')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// ⭐ The reference cannot go stale
// ---------------------------------------------------------------------------

describe('the formatting reference', () => {
  /**
   * ⭐ THE ASSERTION THIS FILE EXISTS FOR.
   *
   * Phase 2 adds tables, highlight, colour, alignment and maths. The day one
   * lands, a hand-written reference silently starts lying about what the editor
   * can do, and nothing would notice. So every schema name must be accounted
   * for - documented, or explicitly marked structural.
   */
  it('⛔ every node and mark in the schema is accounted for', () => {
    expect(undocumentedNames()).toEqual([]);
  });

  it('⛔ found names to check - the control', () => {
    // If schemaNames() returned nothing, "every name is accounted for" would be
    // trivially true, which is indistinguishable from a complete reference.
    expect(schemaNames().length).toBeGreaterThanOrEqual(15);
    expect(schemaNames()).toEqual([...nodeNames(), ...markNames()].sort());
  });

  it('shows the things worth showing, and hides the structural ones', () => {
    const shown = referenceEntries().map((e) => e.name);
    for (const name of ['heading', 'bold', 'link', 'codeBlock']) expect(shown).toContain(name);
    // `doc` and `text` are structure, not formatting.
    for (const name of ['doc', 'text', 'paragraph']) expect(shown).not.toContain(name);
  });

  it('every shown entry has a label, and most have a shortcut', () => {
    const entries = referenceEntries();
    for (const entry of entries) expect(entry.label.length).toBeGreaterThan(2);
    expect(entries.filter((e) => e.shortcut !== null).length).toBeGreaterThan(entries.length / 2);
  });

  it('⚠️ lists what is NOT available, as explicitly as what is', () => {
    // "I typed it and nothing happened" is the failure this issue is about.
    // Absence has to be as visible as presence.
    expect(NOT_YET).toEqual(HINTABLE_FEATURES);
    expect(NOT_YET.map((f) => f.feature)).toContain('maths');
  });

  it('⛔ everything it can hint about is also listed as unavailable', () => {
    // Otherwise a hint would name something the reference claims works.
    const listed = new Set(NOT_YET.map((f) => f.feature));
    for (const { feature } of HINTABLE_FEATURES) expect(listed.has(feature)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// ⛔ The preview renders through the real thing
// ---------------------------------------------------------------------------

describe('the published preview', () => {
  const actions = readFileSync('src/app/(admin)/admin/(signed-in)/posts/actions.ts', 'utf8');
  const component = readFileSync('src/editor/PublishedPreview.tsx', 'utf8');

  it('⛔ calls renderPost - the SAME function publishing uses', () => {
    /**
     * A preview backed by a second implementation would agree with itself and
     * disagree with reality, which is worse than no preview: I would trust it.
     */
    expect(actions).toMatch(/renderPost\(/);
  });

  it('⛔ contains no second renderer', () => {
    // The shapes a parallel implementation would take.
    expect(actions).not.toMatch(/renderToHTMLString/);
    expect(component).not.toMatch(/renderToHTMLString|generateHTML/);
  });

  it('reports a rejection rather than hiding it', () => {
    // ⭐ A rejection is worth MORE than a successful preview: it is the same
    // rejection publishing would give, found before pressing Publish.
    expect(actions).toContain('PublishRejected');
    expect(component).toContain('This would not publish');
  });

  it('requires admin and checks the origin, like every other action', () => {
    const preview = actions.slice(actions.indexOf('export async function previewAction'));
    expect(preview).toContain('requireAdmin');
    expect(preview).toContain('assertSameOriginHeaders');
  });
});
