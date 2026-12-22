// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  LOCAL_DRAFT_VERSION,
  browserStorage,
  draftKey,
  parseDraft,
  readDraft,
  sameContent,
  writeDraft,
} from '../src/editor/localDraft';
import type { DraftFields } from '../src/editor/localDraft';

/**
 * ⭐ #302, part 1 — the pieces. The form's behaviour is in post-form-local-copy.test.tsx.
 *
 * ⛔ Every storage here is a fake HANDED IN, never a spy on window.localStorage: on
 * 2026-09-19 `vi.spyOn(window.localStorage, 'getItem')` did nothing in jsdom and three
 * "private window" tests passed against working storage. So each fake that is meant to
 * fail has a control asserting that it does, before anything relies on it.
 */

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
}

/** Accepts every write and keeps none of them. */
class ForgetfulStorage extends MemoryStorage {
  override setItem(key: string, value: string): void {
    void key;
    void value;
  }
}

/** Full. */
class FullStorage extends MemoryStorage {
  override setItem(key: string, value: string): void {
    void key;
    void value;
    throw new DOMException('full', 'QuotaExceededError');
  }
}

const FIELDS: DraftFields = {
  title: 'A title',
  slug: 'a-title',
  slugTouched: false,
  summary: 'One line',
  pinned: false,
  tagText: 'Maths, Rust',
  category: 'Engineering',
  doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'words' }] }] },
};

describe('the key', () => {
  it('is per post, and a post not yet saved has its own', () => {
    expect(draftKey('01ABC')).toBe('theoria:unsaved:01ABC');
    expect(draftKey(undefined)).toBe('theoria:unsaved:new');
  });
});

describe('writing, and reading it back', () => {
  it('a written copy reads back as the same content', () => {
    const storage = new MemoryStorage();
    const result = writeDraft(storage, 'k', FIELDS, 1_700_000_000_000);
    expect(result).toEqual({ ok: true, at: 1_700_000_000_000 });

    const back = readDraft(storage, 'k');
    expect(back).not.toBeNull();
    expect(back!.savedAt).toBe(1_700_000_000_000);
    expect(back!.v).toBe(LOCAL_DRAFT_VERSION);
    expect(sameContent(back!, FIELDS)).toBe(true);
  });

  /**
   * ⛔ "Kept" must mean kept. A storage that accepts the call and drops the value would
   * have the indicator saying a copy exists when closing the tab loses everything.
   */
  it('⛔ a write the storage silently drops is reported as NOT kept', () => {
    const storage = new ForgetfulStorage();
    storage.setItem('probe', 'x');
    expect(storage.getItem('probe'), 'the control: this fake must really drop writes').toBeNull();

    const result = writeDraft(storage, 'k', FIELDS);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toMatch(/did not keep/);
  });

  it('⛔ a full storage says it is full', () => {
    const storage = new FullStorage();
    expect(() => storage.setItem('probe', 'x'), 'the control: this fake must really throw').toThrow();

    const result = writeDraft(storage, 'k', FIELDS);
    expect(result).toEqual({ ok: false, reason: "the browser's storage for this site is full" });
  });

  it('no storage at all says so', () => {
    expect(writeDraft(null, 'k', FIELDS).ok).toBe(false);
    expect(readDraft(null, 'k')).toBeNull();
  });
});

describe('parsing refuses anything it did not write', () => {
  const good = () => ({ v: LOCAL_DRAFT_VERSION, savedAt: 1, ...FIELDS });

  it('the control: its own shape parses', () => {
    expect(parseDraft(JSON.stringify(good()))).not.toBeNull();
  });

  it.each([
    ['junk', 'not json'],
    ['empty', ''],
    ['another version', JSON.stringify({ ...good(), v: 99 })],
    ['a missing title', JSON.stringify({ ...good(), title: undefined })],
    ['a doc that is not a doc', JSON.stringify({ ...good(), doc: { type: 'paragraph' } })],
    ['pinned as a string', JSON.stringify({ ...good(), pinned: 'yes' })],
  ])('%s', (_name, raw) => {
    expect(parseDraft(raw)).toBeNull();
  });
});

describe('sameContent sees every field', () => {
  /**
   * ⛔ One mutation per field, so a field left out of the comparison is a field whose
   * changes are never kept — and this names it. The list is the interface's keys,
   * written as a literal so a new field must be added here on purpose.
   */
  const changes: Array<[keyof DraftFields, DraftFields[keyof DraftFields]]> = [
    ['title', 'Another'],
    ['slug', 'another'],
    ['slugTouched', true],
    ['summary', 'Another line'],
    ['pinned', true],
    ['tagText', 'Maths'],
    ['category', 'Life'],
    ['doc', { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'other' }] }] }],
  ];

  it('the control: identical forms are the same', () => {
    expect(sameContent(FIELDS, { ...FIELDS })).toBe(true);
    expect(changes.map(([field]) => field).sort()).toEqual(Object.keys(FIELDS).sort());
  });

  it.each(changes)('a change to %s is a change', (field, value) => {
    expect(sameContent(FIELDS, { ...FIELDS, [field]: value })).toBe(false);
  });
});

describe('the storage accessor', () => {
  const original = Object.getOwnPropertyDescriptor(window, 'localStorage')!;
  afterEach(() => {
    Object.defineProperty(window, 'localStorage', original);
  });

  it('returns the real storage when there is one', () => {
    expect(browserStorage()).toBe(window.localStorage);
  });

  it('⛔ returns null, rather than throwing, when merely reading it throws', () => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    expect(() => window.localStorage, 'the control: the stub must bite').toThrow();
    expect(browserStorage()).toBeNull();
  });
});
