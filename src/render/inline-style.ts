import { TEXT_ALIGN_CLASS } from '@/editor/styling';
import { paletteClass } from './palette';

/**
 * ⭐ §2.4 step 6: inline style → allowlisted class, at publish time.
 *
 * ⚠️ The plan treats this as the payoff for font-size and colour marks. Those
 * arrived in #121 - but this module existed before them, because Shiki needs it
 * too, and I only found that by looking at what Shiki actually emits:
 *
 *     <span style="color:var(--shiki-token-keyword)">const</span>
 *
 * CSS-variables mode replaces the hex colour with a variable. It does NOT stop
 * being an inline style, so on its own it does not let the public CSP drop
 * 'unsafe-inline' from style-src - which is the entire reason the plan chose it.
 *
 * So every `color:var(--shiki-NAME)` becomes `class="sk-NAME"`, and the colours
 * live in a stylesheet. #121 added the editor's own font-size, colour,
 * highlight and text-align to the same mechanism.
 *
 * ⛔ Fail CLOSED. Anything that is not exactly the expected shape has its style
 * attribute dropped rather than passed through, and sanitize.ts does not allow
 * `style` at all, so a miss costs a token its colour instead of costing the
 * whole page its CSP.
 */

/** `--shiki-token-keyword` → `sk-token-keyword`. Letters, digits and dashes only. */
const SHIKI_VARIABLE = /^--shiki-([a-z0-9-]+)$/;

function shikiClass(property: string, value: string): string | null {
  const variable = value.trim().match(/^var\((--shiki-[a-z0-9-]+)\)$/);
  if (!variable) return null;

  const name = variable[1]!.match(SHIKI_VARIABLE);
  if (!name) return null;

  if (property === 'color') return `sk-${name[1]}`;
  if (property === 'background-color') return `skbg-${name[1]}`;
  return null;
}

/**
 * ⭐ #121: the editor's own styles. Tiptap emits `style="font-size: 1.25rem"`,
 * `style="color: #b91c1c"`, `<mark style="background-color: #fef08a">` and
 * `style="text-align: center"`.
 *
 * ⛔ #149 replaced the FIXED TABLE this used with a function of the value, per
 * ADR-0003. It asks "is this the right SHAPE" instead of "is this in the list",
 * and the rule for whatever comes out is written into the generated palette at
 * publish. The fail-closed behaviour is unchanged: a value of the wrong shape
 * gets no class, the declaration is dropped, and the span loses its colour
 * rather than the page losing its CSP.
 *
 * ⚠️ Alignment is still a fixed table, and rightly — `text-align` has three
 * values I will ever use and they are not a colour space. A shape check there
 * would be a regex that accepts `text-align: -webkit-match-parent`.
 *
 * ⚠️ Lower-cased and whitespace-stripped first, because `#FF0000` and `#ff0000`
 * are the same colour and a paste can produce either.
 */
function editorClass(property: string, value: string): string | null {
  const v = value.trim().toLowerCase();

  if (property === 'font-size') return paletteClass('fs', v);
  if (property === 'color') return paletteClass('tc', v);
  if (property === 'background-color') return paletteClass('hl', v);
  if (property === 'text-align') return TEXT_ALIGN_CLASS[v] ?? null;
  return null;
}

function classesForDeclaration(property: string, value: string): string | null {
  // ⚠️ Shiki first: its values are `var(--shiki-…)`, which no editor palette
  // contains, so the two cannot collide. Order is for clarity, not correctness.
  return shikiClass(property, value) ?? editorClass(property, value);
}

/**
 * Rewrites every `style="…"` attribute into classes, or removes it.
 *
 * ⚠️ A regex over HTML, which is normally the wrong tool. It is acceptable here
 * for one specific reason: this runs on output we just generated ourselves from
 * a validated ProseMirror document, not on author-supplied HTML - and whatever
 * it misses, DOMPurify removes immediately afterwards.
 */
export function inlineStyleToClass(html: string): string {
  return html.replace(
    /(<[a-z][a-z0-9]*)([^>]*?)\sstyle="([^"]*)"([^>]*>)/gi,
    (_match, open: string, before: string, style: string, after: string) => {
      const classes: string[] = [];

      for (const declaration of style.split(';')) {
        if (declaration.trim() === '') continue;
        const [property, ...rest] = declaration.split(':');
        const mapped = classesForDeclaration(property!.trim().toLowerCase(), rest.join(':'));
        // ⛔ An unrecognised declaration is simply not carried over. It is not
        // an error - Shiki may add one - but it never survives as a style.
        if (mapped !== null) classes.push(mapped);
      }

      // Nothing recognised: drop the attribute entirely. ⛔ Never keep it "just
      // in case" - that is how the CSP exception comes back.
      if (classes.length === 0) return `${open}${before}${after}`;

      const merged = mergeClassAttribute(`${before}${after}`, classes);
      return `${open}${merged}`;
    },
  );
}

/** Adds classes to an existing class="…" if there is one, else creates it. */
function mergeClassAttribute(rest: string, classes: string[]): string {
  const existing = rest.match(/\sclass="([^"]*)"/i);
  if (existing) {
    const merged = `${existing[1]} ${classes.join(' ')}`.trim();
    return rest.replace(existing[0], ` class="${merged}"`);
  }
  // Insert before the closing '>' of the tag.
  return rest.replace(/(\/?>)\s*$/, ` class="${classes.join(' ')}"$1`);
}

/** True if any tag still carries a style attribute. Used by the tests. */
export function hasInlineStyle(html: string): boolean {
  return /<[a-z][a-z0-9]*[^>]*\sstyle=/i.test(html);
}
