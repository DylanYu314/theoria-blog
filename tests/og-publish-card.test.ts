import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureCard } from '../src/og/publish-card';
import type { CardPost } from '../src/og/publish-card';
import { cardKey } from '../src/og/card';
import { MediaNotConfigured } from '../src/media/r2';
import type { MediaConfig } from '../src/media/r2';

/**
 * ⭐ #118. What publishing does about the card, and what it says.
 * ⛔ The rule: the stored url is the card of the CURRENT title, or null.
 */

const CONFIG: MediaConfig = {
  accountId: 'acct',
  accessKeyId: 'k',
  secretAccessKey: 's',
  bucket: 'media',
  publicHost: 'img.yoursite.example',
};

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const render = vi.fn(async () => PNG);
const put = vi.fn<(config: MediaConfig, key: string, body: Buffer, type: string) => Promise<void>>(async () => undefined);
const deps = { config: () => CONFIG, render, put };

beforeEach(() => {
  render.mockClear();
  put.mockClear();
});

const post = (over: Partial<CardPost> = {}): CardPost => ({
  id: '01POST',
  title: 'Folders',
  publishedAt: 1_790_000_000,
  status: 'published',
  ogImageUrl: null,
  ...over,
});

const urlFor = (p: CardPost) => `https://img.yoursite.example/${cardKey(p.id, p)}`;

describe('the stubs bite', () => {
  it('a card that is made goes through the injected render and put — nothing else', async () => {
    await ensureCard(post(), deps);
    expect(render).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledTimes(1);
  });
});

describe('a published post with a new title gets a new card', () => {
  it('drawn, written to its own key as a png, and its url returned', async () => {
    const p = post();
    expect(await ensureCard(p, deps)).toEqual({ kind: 'made', url: urlFor(p) });
    expect(put).toHaveBeenCalledWith(CONFIG, cardKey(p.id, p), PNG, 'image/png');
  });

  /** ⛔ The issue's control: re-publishing an EDIT regenerates, or the card keeps the old title forever. */
  it('a changed title, with the old card stored, draws again at a different url', async () => {
    const old = post({ title: 'Old title' });
    const renamed = post({ title: 'New title', ogImageUrl: urlFor(old) });
    const outcome = await ensureCard(renamed, deps);
    expect(outcome).toEqual({ kind: 'made', url: urlFor(renamed) });
    expect(outcome.url).not.toBe(urlFor(old));
  });

  it('an unchanged title draws NOTHING — a typo fix in the body costs no render', async () => {
    const p = post();
    expect(await ensureCard({ ...p, ogImageUrl: urlFor(p) }, deps)).toEqual({ kind: 'unchanged', url: urlFor(p) });
    expect(render).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });
});

describe('no card, and the old one CLEARED, never kept', () => {
  const stale = 'https://img.yoursite.example/og/01POST-0000000000000000.png';

  it('a draft has none', async () => {
    expect(await ensureCard(post({ status: 'draft', ogImageUrl: stale }), deps)).toMatchObject({ kind: 'none', url: null });
    expect(render).not.toHaveBeenCalled();
  });

  /** ⛔ Tofu is not an error, so a title the font cannot draw gets no card — and says which characters. */
  it('a title with a character the font lacks has none, and the reason names it', async () => {
    const outcome = await ensureCard(post({ title: 'Ancient 𠀀', ogImageUrl: stale }), deps);
    expect(outcome).toMatchObject({ kind: 'none', url: null });
    expect(outcome.kind === 'none' && outcome.reason).toContain('𠀀');
    expect(render).not.toHaveBeenCalled();
  });

  it('with no R2 configured, it says so rather than pretending', async () => {
    const outcome = await ensureCard(post({ ogImageUrl: stale }), {
      ...deps,
      config: () => {
        throw new MediaNotConfigured(['MEDIA_R2_BUCKET']);
      },
    });
    expect(outcome).toMatchObject({ kind: 'none', url: null });
    expect(outcome.kind === 'none' && outcome.reason).toContain('MEDIA_R2_BUCKET');
  });

  /** ⛔ A REJECTION, not a bad status: the branch every earlier fixture here missed (2026-09-18). */
  it('an upload that rejects is a failure with its message, and clears', async () => {
    const outcome = await ensureCard(post({ ogImageUrl: stale }), {
      ...deps,
      put: async () => {
        throw new Error('could not write og/x.png to media: 403');
      },
    });
    expect(outcome).toEqual({ kind: 'failed', url: null, reason: 'could not write og/x.png to media: 403' });
  });

  it('a render that throws is a failure too, and nothing is uploaded', async () => {
    const outcome = await ensureCard(post(), {
      ...deps,
      render: async () => {
        throw new Error('satori: font not found');
      },
    });
    expect(outcome).toMatchObject({ kind: 'failed', url: null });
    expect(put).not.toHaveBeenCalled();
  });
});
