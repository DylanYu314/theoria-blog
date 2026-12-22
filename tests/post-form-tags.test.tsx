// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type { TagRef } from '../src/lib/taxonomy-slug';

/**
 * ⭐ #217. The tag field in the post form — the way in. A tag table that only
 * the API could write would be the pinning shape again (#212).
 */

const publishAction = vi.fn<(input: Record<string, unknown>) => Promise<unknown>>(async () => ({
  ok: true,
  id: 'p1',
  slug: 'a-post',
  status: 'published',
  url: '/posts/a-post',
  purgeFailures: [],
}));

vi.mock('@/app/(admin)/admin/(signed-in)/posts/actions', () => ({
  publishAction: (input: Record<string, unknown>) => publishAction(input),
}));

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  publishAction.mockClear();
});

const KNOWN: TagRef[] = [
  { slug: 'sqlite', name: 'SQLite' },
  { slug: 'maths', name: 'Maths' },
  { slug: 'c++', name: 'C++' },
];

async function mountForm(tags: string[] = [], category = '', known: TagRef[] = KNOWN) {
  const { PostForm } = await import('../src/editor/PostForm');
  const host = document.createElement('div');
  host.className = 'admin';
  document.body.appendChild(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => {
    root = createRoot(host);
    root.render(
      <PostForm
        existing={{
          id: 'p1',
          slug: 'a-post',
          title: 'A post',
          summary: null,
          status: 'published',
          pinned: false,
          tags,
          category,
          doc: { type: 'doc', content: [{ type: 'paragraph' }] },
        }}
        tagSuggestions={known}
        categorySuggestions={[{ slug: 'engineering', name: 'Engineering' }, { slug: '生活', name: '生活' }]}
      />,
    );
  });
  return host;
}

function type(host: HTMLElement, value: string, field = '#tags'): void {
  const input = host.querySelector<HTMLInputElement>(field)!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const chipsIn = (host: HTMLElement, label: string) => [
  ...host.querySelectorAll<HTMLButtonElement>(`[aria-label="${label}"] button`),
];
const categoryChips = (host: HTMLElement) => chipsIn(host, 'My categories');
const tagChips = (host: HTMLElement) => chipsIn(host, 'Tags used before');
const click = (chips: HTMLButtonElement[], name: string) => act(() => chips.find((b) => b.textContent === name)!.click());

async function publish(host: HTMLElement): Promise<Record<string, unknown>> {
  const button = [...host.querySelectorAll('button')].find((b) => /Update|Publish/.test(b.textContent ?? ''))!;
  await act(async () => button.click());
  expect(publishAction).toHaveBeenCalledTimes(1);
  return publishAction.mock.calls[0]![0];
}

describe('the tag field', () => {
  it('has a label, and shows the post\'s tags when it is reopened', async () => {
    const host = await mountForm(['Maths', '数学']);
    expect(host.querySelector('label[for="tags"]')?.textContent).toBe('Tags');
    expect(host.querySelector<HTMLInputElement>('#tags')!.value).toBe('Maths, 数学');
  });

  /** ⛔ THE PIPELINE, not the part: what the field holds is what Publish sends. */
  it('sends what I typed, split — the server decides what is the same tag', async () => {
    const host = await mountForm();
    type(host, 'sqlite, New thing， 数学');
    expect(await publish(host)).toMatchObject({ tags: ['sqlite', 'New thing', '数学'] });
  });

  /** ⛔ An emptied field must send [] — "remove them all" — never undefined, "leave them". */
  it('an emptied field sends an empty list, which removes them', async () => {
    const host = await mountForm(['Maths']);
    type(host, '');
    expect(await publish(host)).toMatchObject({ tags: [] });
  });
});

describe('the preview says what will happen', () => {
  it('a different spelling of a tag I have used JOINS it, and a new one says so', async () => {
    const host = await mountForm();
    type(host, 'sqlite, Maths, Brand new');
    const preview = host.querySelector('.tagpreview')!.textContent;
    expect(preview).toContain('sqlite joins SQLite');
    expect(preview).toContain('Maths existing');
    expect(preview).toContain('Brand new new');
  });

  it('a name that cannot be a tag is refused before I publish', async () => {
    const host = await mountForm();
    type(host, 'Maths, !!!');
    expect(host.querySelector('.tagpreview.error')?.textContent).toContain('cannot be a tag');
  });
});

describe('tags I have used before', () => {
  it('are offered as buttons, and one already in the field is not offered again', async () => {
    const host = await mountForm(['maths']);
    const offered = tagChips(host).map((b) => b.textContent);
    expect(offered).toEqual(['SQLite', 'C++']);
  });

  it('clicking one adds it to the field, after a comma', async () => {
    const host = await mountForm(['Maths']);
    const sqlite = tagChips(host).find((b) => b.textContent === 'SQLite')!;
    act(() => sqlite.click());
    expect(host.querySelector<HTMLInputElement>('#tags')!.value).toBe('Maths, SQLite');
  });

  it('into an empty field, without a leading comma', async () => {
    const host = await mountForm();
    const cpp = tagChips(host).find((b) => b.textContent === 'C++')!;
    act(() => cpp.click());
    expect(host.querySelector<HTMLInputElement>('#tags')!.value).toBe('C++');
  });
});

describe('the category field (#242)', () => {
  it('has a label, shows the post\'s category when reopened, and offers the ones in use', async () => {
    const host = await mountForm([], 'Engineering');
    expect(host.querySelector('label[for="category"]')?.textContent).toBe('Category');
    expect(host.querySelector<HTMLInputElement>('#category')!.value).toBe('Engineering');
    expect(categoryChips(host).map((b) => b.textContent)).toEqual(['Engineering', '生活']);
  });

  it('sends what I typed', async () => {
    const host = await mountForm();
    type(host, 'engineering', '#category');
    expect(await publish(host)).toMatchObject({ category: 'engineering' });
  });

  /** ⛔ An emptied field sends '' — "none" — never undefined, "leave it". */
  it('an emptied field sends an empty string, which clears it', async () => {
    const host = await mountForm([], 'Engineering');
    type(host, '', '#category');
    expect(await publish(host)).toMatchObject({ category: '' });
  });

  it('says a different spelling joins the existing one', async () => {
    const host = await mountForm();
    type(host, 'engineering', '#category');
    expect(host.querySelector('#category ~ .tagpreview')?.textContent).toContain('engineering joins Engineering');
  });
});

describe('⭐ #304: choosing a category without typing', () => {
  it('a click chooses it and Publish sends it; a second click clears it', async () => {
    const host = await mountForm();
    expect(categoryChips(host).map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false']);

    click(categoryChips(host), '生活');
    expect(host.querySelector<HTMLInputElement>('#category')!.value).toBe('生活');
    // ⛔ The other one is still there: choosing must not hide what I could change to.
    expect(categoryChips(host).map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true']);

    click(categoryChips(host), '生活');
    expect(host.querySelector<HTMLInputElement>('#category')!.value).toBe('');

    click(categoryChips(host), 'Engineering');
    expect(await publish(host)).toMatchObject({ category: 'Engineering' });
  });

  it('⛔ a new name still makes a new one, with no chip pressed', async () => {
    const host = await mountForm();
    type(host, 'Travel', '#category');
    expect(categoryChips(host).map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false']);
    expect(await publish(host)).toMatchObject({ category: 'Travel' });
  });
});

describe('⭐ #304: the tag row narrows to what I am typing', () => {
  // Forty, and two that share letters, so "narrowed" cannot be mistaken for "cut at twenty".
  const FORTY: TagRef[] = [
    ...Array.from({ length: 38 }, (_, i) => ({ slug: `topic-${i}`, name: `Topic ${i}` })),
    { slug: 'maths', name: 'Maths' },
    { slug: 'mathml', name: 'MathML' },
  ];
  const names = (host: HTMLElement) => tagChips(host).map((b) => b.textContent);

  it('shows twenty and says how many are left out', async () => {
    const host = await mountForm([], '', FORTY);
    expect(names(host)).toHaveLength(20);
    expect(host.querySelector('[aria-label="Tags used before"]')!.textContent).toContain('and 20 more');
  });

  it('⛔ two letters leave only the matching ones, from past the first twenty too', async () => {
    const host = await mountForm([], '', FORTY);
    type(host, 'Topic 1, MA');
    expect(names(host)).toEqual(['Maths', 'MathML']);
  });

  it('⛔ choosing one REPLACES the letters I typed, and keeps the tags before them', async () => {
    const host = await mountForm([], '', FORTY);
    type(host, 'Topic 1，ma');
    click(tagChips(host), 'Maths');
    expect(await publish(host)).toMatchObject({ tags: ['Topic 1', 'Maths'] });
  });

  it('a finished tag at the end is not a search: the rest are still offered', async () => {
    const host = await mountForm(['Maths'], '', FORTY);
    expect(names(host)).toHaveLength(20);
    expect(names(host)).not.toContain('Maths');
  });

  it('a name matching nothing offers nothing, and is still sent as a new tag', async () => {
    const host = await mountForm([], '', FORTY);
    type(host, 'zebra');
    expect(names(host)).toEqual([]);
    expect(host.querySelector('.tagpreview')!.textContent).toContain('zebra new');
    expect(await publish(host)).toMatchObject({ tags: ['zebra'] });
  });
});
