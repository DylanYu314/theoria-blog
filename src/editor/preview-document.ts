import { POST_STYLESHEET_PATH } from '@/render/stylesheet';

/**
 * ⭐ The document the "View as published" iframe shows. #141.
 *
 * ⛔ In its own module, with no React and no server action, so a test can build
 * the real thing rather than a copy of it. The bug this fixes was a preview that
 * disagreed with the published page; a test asserting against a second
 * hand-written template would have been the same mistake one level up.
 */

/**
 * ⚠️ The wrapper elements are the ones `(public)/posts/[slug]/page.tsx` renders
 * around a post body: `article.post` for the page rules, `div.prose` for the
 * body rules. Both are load-bearing — `post.css` scopes 18 rules to
 * `article.post` and a dozen more to `.prose`, so dropping either one silently
 * removes half the styling and leaves a preview that looks *nearly* right.
 */
export const PREVIEW_WRAPPER_CLASSES = { article: 'post', body: 'prose' } as const;

/**
 * ⭐ #149. `paletteCss` carries the rules for this document's own colours and
 * sizes, INLINE.
 *
 * ⛔ Not a link to /palette.css. That file only has rules for values already
 * saved, and the colour I want to check is usually the one I just picked — the
 * preview would show it as no colour at all, which is the exact class of bug
 * #141 fixed by giving the preview the real stylesheet.
 *
 * ⚠️ An inline <style> inside the iframe. The srcdoc frame inherits the ADMIN
 * page's policy, and that page already serves ADMIN_CSS the same way; §2.7's
 * `style-src 'self'` is about the PUBLIC pages, which this is not one of.
 *
 * ⛔ That distinction became LOAD-BEARING on 2026-09-19, when #236 turned the CSP
 * from report-only to enforcing. It was a paragraph of reasoning until then.
 */
export type PreviewTheme = 'light' | 'dark';

/**
 * ⭐ #233, amendment A5. `data-theme` on the iframe's own <html>, which is what
 * lets the preview show a theme other than the one my machine is set to.
 *
 * ⛔ A5'S STATED CAUSE IS WRONG AND I WROTE IT. The amendment says the preview
 * "can only ever show the light half" because `src/admin/css.ts` has no
 * `prefers-color-scheme` — but this document LINKS post.css, so it has had every
 * dark rule all along. The real reason is that the iframe inherits the OS
 * setting: on a light machine you see light, and there is no way to ask for dark.
 * ⚠️ The conclusion survived; the mechanism did not. *Did I verify that, or
 * reason it?*
 *
 * So no dark ADMIN_CSS is needed — which is just as well, because a dark admin
 * chrome is a far bigger change than the issue asked for, and I would have built
 * it on a false premise.
 */
export function previewDocument(
  html: string,
  styleHref: string,
  paletteCss = '',
  theme: PreviewTheme = 'light',
  lang = 'en',
): string {
  const palette = paletteCss.trim() === '' ? '' : `<style>${paletteCss}</style>`;
  return `<!doctype html>
<html lang="${lang}" data-theme="${theme}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${styleHref}">
${palette}</head><body><article class="${PREVIEW_WRAPPER_CLASSES.article}"><div class="${PREVIEW_WRAPPER_CLASSES.body}">${html}</div></article></body></html>`;
}

/** ⚠️ Exported so a test can assert the href it is handed is this file's path. */
export { POST_STYLESHEET_PATH };
