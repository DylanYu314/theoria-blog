// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Editor } from '@tiptap/core';
import { BlockMarks, markBlocks, markedBlocks } from '../src/editor/block-marks';
import { editorExtensions } from '../src/editor/extensions';
import type { TranslationReviewProps } from '../src/admin/TranslationReview';

/** ⭐ #347. The review page through its real component and the real editor. */

const save = vi.fn();
const down = vi.fn();
vi.mock('@/app/(admin)/admin/(signed-in)/posts/review-actions', () => ({
  saveTranslationAction: (...args: unknown[]) => save(...args),
  takeDownTranslationAction: (...args: unknown[]) => down(...args),
  saveNamesAction: vi.fn(),
}));
vi.mock('@/app/(admin)/admin/(signed-in)/posts/actions', () => ({ previewAction: vi.fn() }));

const PREFIX = 'theoria:unsaved:p1:zh';
const KEY = `${PREFIX}:earlier`;
const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const doc = (...lines: string[]) => ({ type: 'doc', content: lines.map(p) });
const PROPS: TranslationReviewProps = {
  postId: 'p1',
  published: true,
  english: { title: 'Apples', summary: '', doc: doc('One', 'Two'), revisionId: 'en-2' },
  behind: 0,
  since: null,
  names: [],
  chinese: { title: '苹果', summary: '', doc: doc('一', '二'), status: 'machine', mine: false, version: 'v1', problems: [], updatedAt: 1000 },
};

let root: Root | undefined;
let host: HTMLElement;
const text = () => host.textContent ?? '';
const button = (name: RegExp) => [...host.querySelectorAll('button')].find((b) => name.test(b.textContent ?? ''));
const click = (name: RegExp) => act(async () => button(name)!.click());
const title = () => host.querySelector<HTMLInputElement>('#zh-title')!;
const type = (value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title(), value);
    title().dispatchEvent(new Event('input', { bubbles: true }));
  });
const copies = () => Object.keys(window.localStorage).filter((k) => k.startsWith(PREFIX)).map((k) => JSON.parse(window.localStorage.getItem(k)!) as { title: string; version: string; blocks?: number[] });
const stored = () => (expect(copies().length).toBeLessThan(2), copies()[0] ?? null);
const copy = (over: Record<string, unknown> = {}) =>
  window.localStorage.setItem(KEY, JSON.stringify({ v: 1, savedAt: 9_000_000, title: '没保存', slug: '', slugTouched: true, summary: '', pinned: false, tagText: '', category: '', doc: doc('一', '二'), version: 'v1', ...over }));

async function mount(over: Partial<TranslationReviewProps> = {}) {
  const { TranslationReview } = await import('../src/admin/TranslationReview');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<TranslationReview {...PROPS} {...over} />));
}
const leave = () => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
};

beforeEach(() => {
  window.localStorage.clear();
  save.mockReset().mockResolvedValue({ ok: true, status: 'human', version: 'v2', behind: 0, purgeFailures: [], embedNotes: [] });
  down.mockReset().mockResolvedValue({ ok: true, purgeFailures: [] });
});
afterEach(leave);

describe('saving', () => {
  it('⭐ publishes what is on the page, over the version it showed, and then the next', async () => {
    await mount();
    await click(/I’ve read this/);
    expect(save.mock.calls[0]![0]).toMatchObject({ postId: 'p1', version: 'v1', stood: 'machine', title: '苹果', publish: true, caughtUpTo: null });
    expect(text()).toContain('Published.');
    await type('红苹果');
    await click(/Publish the changes/);
    expect(save.mock.calls[1]![0]).toMatchObject({ version: 'v2', stood: 'human', title: '红苹果' });
  });

  it('⛔ what is typed while a save is on its way is still unsaved after it', async () => {
    let finish!: (value: unknown) => void;
    save.mockReturnValue(new Promise((done) => (finish = done)));
    await mount();
    await type('一');
    await click(/Save, not public yet/);
    await type('一二');
    await act(async () => finish({ ok: true, status: 'machine', version: 'v2', behind: 0, purgeFailures: [], embedNotes: [] }));
    expect(text()).toContain('Unsaved changes');
    leave();
    expect(stored()).toMatchObject({ title: '一二', version: 'v2' });
  });

  it.each([
    ['refused', () => save.mockResolvedValue({ ok: false, error: 'the Chinese has changed' }), 'the Chinese has changed'],
    ['never answered', () => save.mockRejectedValue(new TypeError('fetch failed')), 'may have been saved'],
  ])('⛔ a save that is %s says so and keeps the text', async (_, arrange, words) => {
    arrange();
    await mount();
    await type('我的');
    await click(/I’ve read this/);
    expect(text()).toContain(words);
    expect(text()).toContain('not public');
    leave();
    expect(stored()?.title).toBe('我的');
  });

  it('caught up only when I say so, with the English that was shown', async () => {
    await mount({ behind: 2, since: { changed: [1], removed: 0, title: false } });
    expect(host.querySelectorAll('.english .was-changed')).toHaveLength(1);
    await act(async () => host.querySelector<HTMLInputElement>('#caught-up')!.click());
    await click(/I’ve read this/);
    expect(save.mock.calls[0]![0]).toMatchObject({ caughtUpTo: 'en-2' });
    expect(host.querySelectorAll('.was-changed')).toHaveLength(0);
  });

  it('⛔ says so when the English moved on while the page was open', async () => {
    save.mockResolvedValue({ ok: true, status: 'human', version: 'v2', behind: 1, purgeFailures: [], embedNotes: [] });
    await mount({ behind: 2, since: { changed: [1], removed: 0, title: false } });
    await act(async () => host.querySelector<HTMLInputElement>('#caught-up')!.click());
    await click(/I’ve read this/);
    expect(text()).toContain('while this page was open');
    expect(host.querySelector('#caught-up')).toBeNull();
    expect(host.querySelectorAll('.was-changed')).toHaveLength(0);
  });

  it('takes a live one down in one click', async () => {
    await mount({ chinese: { ...PROPS.chinese, status: 'reviewed' } });
    await click(/Take it down/);
    expect(down).toHaveBeenCalledWith('p1');
    expect(text()).toContain('No reader can see it');
  });
});

describe('⛔ text that was typed and not saved', () => {
  it('is offered, not applied, and is gone only when I say so', async () => {
    copy();
    await mount();
    expect(title().value).toBe('苹果');
    expect(text()).not.toContain('replaces that newer text');
    await click(/^Restore$/);
    expect(title().value).toBe('没保存');
    leave();
    expect(stored()?.title).toBe('没保存');
    await mount();
    await click(/^Discard$/);
    leave();
    expect(stored()).toBeNull();
  });

  it('⛔ nothing can be typed until it is answered, so nothing typed is lost', async () => {
    copy();
    await mount();
    expect(host.querySelector('.chinese')!.hasAttribute('inert')).toBe(true);
    await click(/^Restore$/);
    expect(host.querySelector('.chinese')!.hasAttribute('inert')).toBe(false);
  });

  it('⛔ two tabs keep a copy each, and both are offered later', async () => {
    await mount();
    await type('甲');
    const first = root!;
    root = undefined;
    const hostA = host;
    await mount();
    await type('乙');
    leave();
    act(() => first.unmount());
    hostA.remove();
    expect(copies().map((c) => c.title).sort()).toEqual(['乙', '甲'].sort());
    await mount();
    await click(/^Discard$/);
    expect(text()).toContain('found in this browser');
    expect(copies()).toHaveLength(1);
  });

  it('⛔ remembers where the listed problems had moved to', async () => {
    const problems = [{ path: [1], attribute: null, source: 'Two', reason: '', lost: [] }];
    copy({ doc: doc('新', '一', '二'), blocks: [2] });
    await mount({ chinese: { ...PROPS.chinese, problems } });
    await click(/^Restore$/);
    expect(host.querySelector('.lost-marks')!.textContent).toBe('二');
    await click(/Save, not public yet/);
    expect(save.mock.calls[0]![0]).toMatchObject({ problemBlocks: [2] });
  });

  it('and does not guess when the copy is of another version', async () => {
    const problems = [{ path: [1], attribute: null, source: 'Two', reason: '', lost: [] }];
    copy({ doc: doc('新', '一', '二'), blocks: [2], version: 'v0' });
    await mount({ chinese: { ...PROPS.chinese, problems } });
    await click(/^Restore$/);
    expect(host.querySelector('.lost-marks')).toBeNull();
    await click(/^Two$/);
    expect(text()).toContain('not in the text any more');
  });

  it('⭐ warns when the Chinese is another version, though the copy is the later of the two', async () => {
    copy({ version: 'v0' });
    await mount();
    expect(text()).toContain('replaces that newer text');
  });

  it('one from the history first, and the unsaved copy after it whatever I answer', async () => {
    copy();
    await mount({ revision: { at: 500, title: '旧的', summary: '', doc: doc('旧') } });
    expect(text()).toContain('ready to restore');
    await click(/Leave it/);
    expect(text()).toContain('found in this browser');
    expect(stored()?.title).toBe('没保存');
  });

  it('⛔ a copy the editor cannot open does not take the page down, and is not deleted', async () => {
    copy({ doc: { type: 'doc', content: [{ type: 'fromTheFuture' }] } });
    await mount();
    expect(title().value).toBe('苹果');
    leave();
    expect(stored()?.title).toBe('没保存');
  });
});

describe('marks on blocks', () => {
  let editor: Editor;
  const at = () => markedBlocks(editor, 'lost', 1)[0];
  const drawn = () => [...editor.view.dom.children].flatMap((el, i) => (el.classList.contains('lost') ? [i] : []));
  beforeEach(() => {
    editor = new Editor({ element: document.createElement('div'), extensions: [...editorExtensions, BlockMarks], content: doc('one', 'two', 'three') });
    markBlocks(editor, 'lost', [1]);
  });
  afterEach(() => editor.destroy());
  // "two" is from 6 to 9: <p>one</p> is 5 long.
  it.each<[string, () => void, number]>([
    ['nothing', () => undefined, 1],
    ['typing in it', () => void editor.commands.insertContentAt(8, 'x'), 1],
    ['a new block above', () => void editor.commands.insertContentAt(0, p('new')), 2],
    ['the one above deleted', () => void editor.commands.deleteRange({ from: 0, to: 5 }), 0],
    ['split in the middle', () => void editor.chain().setTextSelection(8).splitBlock().run(), 1],
    ['Enter at its start', () => void editor.chain().setTextSelection(6).splitBlock().run(), 2],
    ['Enter at its end', () => void editor.chain().setTextSelection(9).splitBlock().run(), 1],
    ['made a heading', () => void editor.chain().setTextSelection(8).toggleHeading({ level: 2 }).run(), 1],
    ['made a list', () => void editor.chain().setTextSelection(8).toggleBulletList().run(), 1],
    ['all its words replaced', () => void editor.chain().insertContentAt({ from: 6, to: 9 }, 'other').run(), 1],
  ])('%s', (_, edit, where) => {
    edit();
    expect(at()).toBe(where);
    expect(drawn()).toEqual([where]);
  });
  it('and the block itself deleted', () => {
    editor.commands.deleteRange({ from: 5, to: 10 });
    expect(at()).toBe(-1);
    expect(drawn()).toEqual([]);
  });
});

it('⭐ #369: the names are on the page', async () => {
  await mount({ names: [{ kind: 'tag', id: 't', english: 'Maths', englishDescription: '', name: '', description: '' }] });
  expect(host.querySelector('.chinese .names')?.textContent).toContain('Tag: Maths');
});
