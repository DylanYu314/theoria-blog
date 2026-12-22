/**
 * The languages a code block may be highlighted in.
 *
 * ⛔ Deliberately SEPARATE from shiki.ts, which imports Shiki itself. The editor
 * toolbar needs this list, the editor is a client component, and importing it
 * from shiki.ts would pull a full TextMate grammar engine into the browser
 * bundle - for a dropdown. tests/editor-extensions.test.ts asserts the bundle
 * stays clean.
 *
 * ⚠️ An explicit list, not Shiki's `bundledLanguages`. Every grammar is loaded
 * eagerly into the container at publish, and the full bundle is tens of
 * megabytes of RAM on a box with 384M to spend.
 */
export const HIGHLIGHT_LANGUAGES = [
  'bash',
  'css',
  'diff',
  'dockerfile',
  'html',
  'ini',
  'json',
  'jsx',
  'markdown',
  'nginx',
  'python',
  'sql',
  'tsx',
  'typescript',
  'yaml',
] as const;

export type HighlightLanguage = (typeof HIGHLIGHT_LANGUAGES)[number];

export function isHighlightLanguage(value: unknown): value is HighlightLanguage {
  return typeof value === 'string' && (HIGHLIGHT_LANGUAGES as readonly string[]).includes(value);
}

/**
 * ⭐ The distinction issue #68 exists for.
 *
 * A code block with no language is a deliberate choice - plain text. A code
 * block with a language Shiki cannot load is a MISTAKE: a typo, or a language
 * that is not in the list. Both render identically as uncoloured text, so the
 * author cannot tell which happened, and the editor has to say.
 */
export function languageProblem(value: unknown): 'none' | 'unset' | 'unsupported' {
  if (value === null || value === undefined || value === '') return 'unset';
  return isHighlightLanguage(value) ? 'none' : 'unsupported';
}
