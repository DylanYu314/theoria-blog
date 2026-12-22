import type { Node as PMNode } from '@tiptap/pm/model';

/**
 * Plain text, word count and reading time — a LEAF module (#70).
 *
 * ⛔ These live here rather than in publish.ts so the editor can import them.
 * publish.ts pulls in Shiki, DOMPurify and KaTeX; importing the word count from
 * there would drag all of that into the browser bundle for the sake of a number
 * in the corner of the editor.
 *
 * ⭐ ONE implementation, used by both. The editor shows a live count while I
 * write and the published page shows a count computed at publish — and being
 * told 500 words while the post says 480 is the kind of small wrongness that
 * makes a tool feel untrustworthy. They cannot disagree if there is only one
 * function, and `editor.state.doc` is a PMNode exactly like publish's.
 */

export function extractPlainText(doc: PMNode): string {
  const parts: string[] = [];
  doc.descendants((node) => {
    if (node.isText && node.text) parts.push(node.text);
    else {
      /**
       * ⛔ #112. TEXT THAT LIVES IN AN ATTRIBUTE.
       *
       * An image's caption is real prose on a public page, and it is the one
       * string in an image a reader might search for — but it is an attribute,
       * not a text node, so `isText` never sees it. Without this the caption is
       * in the html and absent from search, the excerpt and the word count,
       * with nothing to notice.
       *
       * ⚠️ The ALT text is deliberately NOT included. It describes the picture
       * for someone who cannot see it; folding it into the body text would put
       * it in excerpts and search results as though it were prose.
       */
      const caption = node.attrs?.caption;
      if (typeof caption === 'string' && caption !== '') parts.push(` ${caption} `);

      // Block boundaries become spaces, so "end.Start" cannot be read as a word.
      if (node.isBlock) parts.push(' ');
    }
    return true;
  });
  return parts.join('').replace(/\s+/g, ' ').trim();
}

/**
 * ⚠️ Chinese has no spaces, so splitting on whitespace would count a whole
 * paragraph as one word and make reading time meaningless. CJK characters are
 * counted individually and everything else by whitespace.
 */
export function countCharacters(plainText: string): number {
  return (plainText.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu) ?? []).length;
}

export function countWords(plainText: string): number {
  const rest = plainText
    .replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu, ' ')
    .trim();
  const words = rest === '' ? 0 : rest.split(/\s+/).length;
  return words + countCharacters(plainText);
}

export const WORDS_PER_MINUTE = 220;

/** ⭐ #348. A character is less than a word: at 220 a minute a Chinese post claims twice its time. */
export const CHARACTERS_PER_MINUTE = 400;

/** `characters` is how many of the words are Chinese characters. */
export function readingSeconds(wordCount: number, characters = 0): number {
  if (wordCount === 0) return 0;
  return Math.max(30, Math.round(((wordCount - characters) / WORDS_PER_MINUTE + characters / CHARACTERS_PER_MINUTE) * 60));
}
