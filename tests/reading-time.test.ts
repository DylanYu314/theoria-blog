import { describe, expect, it } from 'vitest';
import { renderPost } from '../src/render/publish';

/** ⭐ #348. Off what publishing stores, since that is the number a reader is shown. */
const seconds = async (text: string) => (await renderPost({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })).readingSeconds;

describe('reading time', () => {
  it('counts English by the word', async () => expect(await seconds('word '.repeat(440))).toBe(120));
  it('⛔ and Chinese by the character, which is quicker to read than a word', async () => expect(await seconds('字'.repeat(800))).toBe(120));
  it('and a mix as both', async () => expect(await seconds(`${'word '.repeat(220)}${'字'.repeat(400)}`)).toBe(120));
});
