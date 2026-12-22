import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HIGHLIGHT_LANGUAGES,
  isHighlightLanguage,
  languageProblem,
} from '../src/render/languages';
import { renderPost } from '../src/render/publish';

/**
 * ⭐ Issue #68. The language could always be SET - ```python works and always
 * has. What was missing was any way to see it, and any way to tell three
 * different situations apart, because all three look identical at publish:
 *
 *   no language        deliberate - plain text
 *   a typo             mistake
 *   an unsupported one mistake
 */

describe('languageProblem', () => {
  it('⛔ says nothing is wrong with a supported language - the control', () => {
    // Without this, a function that reported a problem for everything would
    // pass every assertion below and warn on every code block I write.
    for (const language of HIGHLIGHT_LANGUAGES) {
      expect(languageProblem(language), language).toBe('none');
    }
  });

  it('tells "unset" apart from "unsupported"', () => {
    // ⭐ The distinction the whole issue is about. Both render uncoloured; only
    // one of them is a mistake.
    expect(languageProblem(null)).toBe('unset');
    expect(languageProblem('')).toBe('unset');
    expect(languageProblem(undefined)).toBe('unset');

    expect(languageProblem('pyhton')).toBe('unsupported');
    expect(languageProblem('brainfuck')).toBe('unsupported');
    expect(languageProblem('C')).toBe('unsupported');
  });

  it('is case sensitive, because Shiki is', () => {
    expect(languageProblem('python')).toBe('none');
    expect(languageProblem('Python')).toBe('unsupported');
  });
});

describe('the selector offers exactly what the renderer can highlight', () => {
  const toolbar = readFileSync('src/editor/Toolbar.tsx', 'utf8');

  it('⛔ reads the list rather than re-typing it', () => {
    // Two lists drift, and the selector would offer something the renderer
    // cannot highlight - the exact confusion this control exists to end.
    expect(toolbar).toContain('HIGHLIGHT_LANGUAGES.map');
    expect(toolbar).not.toMatch(/['"]python['"]\s*,\s*['"]typescript['"]/);
  });

  it('⛔ and every one of them really does highlight - the end-to-end control', async () => {
    // Asserting the lists match proves the two constants are equal. This proves
    // the constant is the one that colours code.
    for (const language of HIGHLIGHT_LANGUAGES) {
      const doc = {
        type: 'doc',
        content: [
          { type: 'codeBlock', attrs: { language }, content: [{ type: 'text', text: 'x = 1' }] },
        ],
      };
      const { html } = await renderPost(doc);
      expect(html, `${language} did not highlight`).toContain('class="sk-');
    }
  }, 30_000);

  it('an unsupported language publishes as plain text rather than failing', async () => {
    // ⚠️ A code block losing its colours is cosmetic. Refusing to publish over
    // it would not be.
    const doc = {
      type: 'doc',
      content: [
        { type: 'codeBlock', attrs: { language: 'pyhton' }, content: [{ type: 'text', text: 'x' }] },
      ],
    };
    const { html } = await renderPost(doc);
    expect(html).toContain('<pre><code>');
    expect(html).not.toContain('class="sk-');
  });

  it('isHighlightLanguage agrees with the list', () => {
    expect(isHighlightLanguage('python')).toBe(true);
    expect(isHighlightLanguage('pyhton')).toBe(false);
    expect(isHighlightLanguage(null)).toBe(false);
    expect(isHighlightLanguage(42)).toBe(false);
  });
});

/**
 * ⛔ Shiki must not reach the browser.
 *
 * The toolbar needs the language list; Shiki is a full TextMate grammar engine.
 * Importing the list from shiki.ts would have pulled all of it into the client
 * bundle for the sake of a dropdown, which is why languages.ts exists at all.
 */
describe('the client bundle stays clean', () => {
  function clientFiles(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) clientFiles(path, out);
      else if (/\.tsx?$/.test(entry)) out.push(path.split(/[\\/]/).join('/'));
    }
    return out;
  }

  const files = clientFiles('src').filter((f) => /^\s*['"]use client['"]/.test(readFileSync(f, 'utf8')));

  it('⛔ found client components to check - the control', () => {
    // A filter that stopped matching would make the assertion below trivially
    // true, and that is indistinguishable from a clean bundle.
    expect(files.length).toBeGreaterThanOrEqual(5);
    expect(files).toContain('src/editor/Toolbar.tsx');
  });

  it('no client component imports shiki, directly or via render/shiki', () => {
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      expect(source, `${file} imports shiki`).not.toMatch(/from ['"]shiki['"]/);
      expect(source, `${file} imports render/shiki`).not.toMatch(/from ['"]@\/render\/shiki['"]/);
    }
  });

  it('languages.ts itself imports nothing', () => {
    // It is the module that exists so the list can cross into the browser.
    const source = readFileSync('src/render/languages.ts', 'utf8');
    expect(source).not.toMatch(/^\s*import\b/m);
  });
});
