import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Node as PMNode } from '@tiptap/pm/model';
import {
  HEADING_LEVELS,
  editorExtensions,
  editorSchema,
  markNames,
  nodeNames,
  headingOptions,
  linkIsInclusive,
  starterKitLinkIsDisabled,
  linkOptions,
} from '../src/editor/extensions';

/**
 * ⭐ src/editor/extensions.ts is imported by BOTH the client editor and the
 * server renderer. A divergence between them produces HTML I never saw in the
 * editor, silently - nothing errors, the node just renders differently or
 * disappears.
 *
 * This file asserts the two things that can prevent that: the schema is what I
 * think it is, and nothing else in the tree builds its own.
 */

// ---------------------------------------------------------------------------
// The schema itself
// ---------------------------------------------------------------------------

/**
 * ⛔ Pinned, not derived. Deriving the expected list from the schema would make
 * this test agree with any schema at all, including an empty one.
 */
const EXPECTED_NODES = [
  'blockMath',
  'blockquote',
  /**
   * ⭐ #112. NOT Tiptap's `image` — ours, whose src publish.ts constrains to the
   * media host. Any-src is a third-party request in a reader's browser.
   */
  'blogImage',
  'bulletList',
  // ⭐ #122. Tables are four nodes and details is three - registering the
  // wrapper alone gives a schema that can describe a table it cannot contain a
  // row of.
  'callout',
  'codeBlock',
  'details',
  'detailsContent',
  'detailsSummary',
  'doc',
  'hardBreak',
  'heading',
  'horizontalRule',
  'inlineMath',
  // ⭐ #245. The url only; publish fetches the card through the SSRF guard.
  'linkEmbed',
  'listItem',
  'orderedList',
  'paragraph',
  'table',
  'tableCell',
  'tableHeader',
  'tableRow',
  'text',
];

/** ⭐ highlight and textStyle arrived with #121. Color and FontSize write onto
 *  textStyle rather than registering marks of their own, which is why they are
 *  not listed here - and why TextStyle must be registered or they silently do
 *  nothing. */
const EXPECTED_MARKS = [
  'bold',
  'code',
  'highlight',
  'italic',
  'link',
  'strike',
  'textStyle',
  'underline',
];

describe('the shared schema', () => {
  it('has exactly the nodes I expect', () => {
    expect(nodeNames()).toEqual(EXPECTED_NODES);
  });

  it('has exactly the marks I expect', () => {
    expect(markNames()).toEqual(EXPECTED_MARKS);
  });

  it('does NOT have the Phase 2 extensions that have not landed yet', () => {
    // The control for the two above. `toEqual` on a sorted list would catch an
    // addition anyway, but this says out loud which absences are deliberate -
    // so adding tables is an edit to this line, not a surprise.
    //
    // ⭐ This tripwire has now fired twice as intended - #121 (highlight,
    // textStyle) and #122 (table, callout, details). Re-pointed each time
    // rather than deleted, so it keeps guarding what is still to come: #123
    // (maths) and #112 (images).
    // ⭐ Fired a third time for #123 (blockMath, inlineMath), and a FOURTH for
    // #112's blogImage. Re-pointed each time rather than deleted, so it keeps
    // guarding what is still to come: Phase 3's link embeds.
    // ⭐ And it fired a FIFTH time for #245's linkEmbed — re-pointed to `image` alone,
    // which is the one that must never arrive.
    //
    // ⚠️ `image` stays on this list deliberately even though blogImage has
    // landed. Tiptap's own Image extension is NOT what we ship - it accepts any
    // src, which is the third-party request a reader's browser must not make.
    // If `image` ever appears here, someone has added the wrong one.
    for (const absent of ['image']) {
      expect(nodeNames()).not.toContain(absent);
    }
  });
});

// ---------------------------------------------------------------------------
// Node.fromJSON is the sanitiser - the property publish.ts (#36) depends on
// ---------------------------------------------------------------------------

const doc = (content: unknown[]) => ({ type: 'doc', content });
const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

/**
 * ⭐ `parseDocument` is fromJSON FOLLOWED BY check(), and the two are not
 * interchangeable - I found that out by writing a test that failed here.
 *
 * ⛔ The plan (§2.4 step 2) says `Node.fromJSON(schema, doc)` is the real
 * sanitiser. It is only half of one. Measured:
 *
 *     unknown node type            fromJSON THROWS   check() never reached
 *     listItem directly under doc  fromJSON ok       check() THROWS
 *     text directly under doc      fromJSON ok       check() THROWS
 *     paragraph inside paragraph   fromJSON ok       check() THROWS
 *
 * fromJSON validates node and mark TYPES. It does not validate STRUCTURE, so a
 * document made only of known nodes in impossible places passes it cleanly and
 * then renders as something the schema says cannot exist. publish.ts (#36) must
 * call both, which is why this helper exists rather than a bare fromJSON.
 */
function parseDocument(json: unknown): PMNode {
  const node = PMNode.fromJSON(editorSchema, json);
  node.check();
  return node;
}

describe('the schema rejects rather than strips', () => {
  it('accepts an ordinary document', () => {
    // ⛔ THE CONTROL. A parser that threw on everything would pass every
    // rejection test below and would make publishing impossible.
    expect(() => parseDocument(doc([paragraph('Hello')]))).not.toThrow();
  });

  it('THROWS on an unknown node type', () => {
    expect(() => parseDocument(doc([{ type: 'evilNode' }]))).toThrow(/Unknown node type/);
  });

  it('THROWS on an unknown mark type', () => {
    expect(() =>
      parseDocument(
        doc([{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'evilMark' }] }] }]),
      ),
    ).toThrow();
  });

  it('THROWS on a known node in an impossible place', () => {
    expect(() => parseDocument(doc([{ type: 'listItem' }]))).toThrow(/Invalid content/);
    expect(() => parseDocument(doc([{ type: 'text', text: 'x' }]))).toThrow(/Invalid content/);
    expect(() =>
      parseDocument(doc([{ type: 'paragraph', content: [{ type: 'paragraph' }] }])),
    ).toThrow(/Invalid content/);
  });

  // ⛔ THE ASSERTION THAT MADE ME WRITE parseDocument. If a future Tiptap made
  // fromJSON structural on its own, this would fail and I would learn it here -
  // and if someone deletes the check() call as redundant, the test above fails
  // and this one explains why it is not.
  it('fromJSON ALONE does not catch a structural problem', () => {
    expect(() => PMNode.fromJSON(editorSchema, doc([{ type: 'listItem' }]))).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Heading levels - a sharp edge I hit while writing this
// ---------------------------------------------------------------------------

describe('heading levels', () => {
  it('offers 2 to 4, never 1', () => {
    // The post title is the page's h1. A second h1 in the body makes the
    // outline ambiguous for screen readers and for Google.
    expect([...HEADING_LEVELS]).toEqual([2, 3, 4]);
  });

  it('⚠️ still accepts level 1 in JSON, because configuring levels does not change the attribute default', () => {
    // Found by inspecting the built schema rather than by trusting the option
    // name: `levels: [2,3,4]` controls the commands and the parser, but the
    // `level` attribute's default stays 1 and fromJSON accepts it.
    expect(editorSchema.nodes.heading!.spec.attrs?.level?.default).toBe(1);
    expect(() =>
      PMNode.fromJSON(editorSchema, doc([{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'x' }] }])),
    ).not.toThrow();
    // ⛔ So the level is NOT safe to trust from the schema alone. publish.ts
    // (#36) validates it with Zod, and this assertion is the reason why.
  });
});

// ---------------------------------------------------------------------------
// ⭐ Nothing else may build its own extension list
// ---------------------------------------------------------------------------

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.tsx?$/.test(entry)) out.push(path);
  }
  return out;
}

const OWNER = join('src', 'editor', 'extensions.ts');

describe('only extensions.ts builds the schema', () => {
  const files = sourceFiles('src');

  it('finds a plausible number of source files', () => {
    // ⛔ THE CONTROL. A walk that stopped matching - a renamed directory, a
    // changed extension filter - would find nothing, and "no file imports
    // Tiptap directly" would be trivially true. That is indistinguishable from
    // a clean tree, which is the failure this whole repo is organised against.
    expect(files.length).toBeGreaterThanOrEqual(15);
    expect(files).toContain(OWNER);
  });

  /**
   * ⚠️ ONE named exception, and it is allowed only because the test below proves
   * it adds nothing to the schema.
   *
   * ⛔ #112's drag-and-drop is a PLUGIN extension — no nodes, no marks. It could
   * not live in extensions.ts: it imports the upload flow, which fetches admin
   * routes, and the server renderer imports extensions.ts. Putting it there
   * would drag all of that into the server and the browser alike, which is the
   * boundary that already broke twice today (sharp, then aws4fetch).
   *
   * ⚠️ An exception justified by a comment is a hole. The one below is justified
   * by an assertion.
   */
  const SCHEMA_FREE_EXTENSIONS = [join('src', 'editor', 'image-drop.ts')];

  it('no other module imports a Tiptap extension package', () => {
    const offenders = files
      .filter((f) => f !== OWNER && !SCHEMA_FREE_EXTENSIONS.includes(f))
      .filter((f) => /from '@tiptap\/(starter-kit|extension-[a-z-]+)'/.test(readFileSync(f, 'utf8')));

    expect(offenders).toEqual([]);
  });

  /**
   * ⛔ THE ASSERTION THAT MAKES THE EXCEPTION SAFE.
   *
   * The rule above exists so the schema is defined once. Exempting a file is
   * only acceptable if that file genuinely cannot change the schema — so this
   * builds the schema BOTH ways and compares the node and mark names.
   *
   * ⭐ Reading the result, not the claim: "FileHandler is a plugin extension" is
   * something I believe about a package I do not maintain.
   */
  it('⛔ and the exempt extension really does add nothing to the schema', async () => {
    const { getSchema } = await import('@tiptap/core');
    const { editorExtensions } = await import('../src/editor/extensions');
    const { ImageDrop } = await import('../src/editor/image-drop');

    const withoutIt = getSchema([...editorExtensions]);
    const withIt = getSchema([...editorExtensions, ImageDrop]);

    expect(Object.keys(withIt.nodes).sort()).toEqual(Object.keys(withoutIt.nodes).sort());
    expect(Object.keys(withIt.marks).sort()).toEqual(Object.keys(withoutIt.marks).sort());

    // ⚠️ The control: the comparison can tell two schemas apart. Without this,
    // a getSchema that returned the same object twice would pass silently.
    const { Node } = await import('@tiptap/core');
    const withExtra = getSchema([...editorExtensions, Node.create({ name: 'canary', group: 'block' })]);
    expect(Object.keys(withExtra.nodes)).toContain('canary');
    expect(Object.keys(withoutIt.nodes)).not.toContain('canary');
  });

  it('the consumers import the shared list, and there is more than one of them', () => {
    // ⛔ The second control. "Nobody imports StarterKit" is also true of a repo
    // with no editor at all, so the consumers are counted too. This number goes
    // up when publish.ts lands in #36.
    const consumers = files.filter(
      (f) => f !== OWNER && /from '\.\/extensions'|from '@\/editor\/extensions'/.test(readFileSync(f, 'utf8')),
    );
    expect(consumers.length).toBeGreaterThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------
// Link protocols - the editor-side half of "no javascript: hrefs"
// ---------------------------------------------------------------------------

describe('link configuration', () => {
  // ⛔ This whole block exists because break 5 found nothing. I set the protocol
  // list to include 'javascript' to watch a test fail, and all 14 stayed green:
  // the allowlist was configured and entirely unasserted.
  it('allows exactly http, https and mailto', () => {
    expect(linkOptions().protocols).toEqual(['http', 'https', 'mailto']);
  });

  it('allows none of the dangerous schemes', () => {
    // Named individually rather than trusting the equality above, so the reason
    // each one is absent is written down.
    for (const scheme of ['javascript', 'data', 'vbscript', 'file', 'blob']) {
      expect(linkOptions().protocols).not.toContain(scheme);
    }
  });

  it('forces rel on every link it renders', () => {
    expect(linkOptions().HTMLAttributes.rel).toBe('noopener noreferrer nofollow ugc');
  });

  it('does not navigate on click inside the editor', () => {
    // Otherwise clicking to place the cursor leaves the page mid-sentence.
    expect(linkOptions().openOnClick).toBe(false);
  });

  /**
   * ⭐ Issue #67, and the reason Link is configured outside StarterKit.
   *
   * An inclusive mark extends to text typed at its boundary - right for bold,
   * wrong for a link. With the default, applying a link from the toolbar and
   * continuing to type produced:
   *
   *     <p>click <a href="…">here plain text after</a></p>
   *
   * Reproduced in a real browser before the fix, and again after.
   */
  it('⛔ is NOT inclusive, so typing after a link does not join it', () => {
    expect(linkIsInclusive()).toBe(false);
  });

  it('⛔ but BOLD still is - the control', () => {
    // Making every mark exclusive would be a different bug with the same shape:
    // I would have to re-apply bold after every word.
    expect(editorSchema.marks.bold!.spec.inclusive).not.toBe(false);
    expect(editorSchema.marks.italic!.spec.inclusive).not.toBe(false);
  });

  it('⚠️ StarterKit has its own Link switched off', () => {
    /**
     * BlogLink replaces it. Registering both makes Tiptap warn "Duplicate
     * extension names found" and pick one - today it picks ours, so the
     * behaviour is right by luck rather than by construction, and the bug would
     * return the day that resolution order changes.
     *
     * ⛔ Found by deleting `link: false` to watch a test fail. Nothing failed,
     * because the schema still said inclusive: false. The duplicate was real and
     * unasserted.
     */
    expect(starterKitLinkIsDisabled()).toBe(true);
    expect(markNames()).toContain('link');
  });

  it('⚠️ is only the first of two defences', () => {
    // The editor config stops me pasting a bad href in. It does NOT stop a
    // doc_json posted directly to the publish endpoint, which never goes near
    // this configuration. publish.ts (#36) re-validates every href with Zod,
    // and this assertion is here so that deleting that step feels wrong.
    expect(HEADING_LEVELS.length).toBeGreaterThan(0); // the file loaded
    expect(headingOptions().levels).toEqual([...HEADING_LEVELS]);
  });
});

describe('the extension list itself', () => {
  it('is a non-empty array', () => {
    // If StarterKit's export shape ever changes, getSchema would still build
    // something and every name assertion above would fail confusingly. This
    // fails clearly instead.
    expect(Array.isArray(editorExtensions)).toBe(true);
    expect(editorExtensions.length).toBeGreaterThan(0);
  });
});
