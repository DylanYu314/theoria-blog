import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type BetterSqlite3 from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, openDatabase, type Db } from '../src/db/client';
import { applyMigrations } from '../src/db/migrate';
import { getPublishedPost, searchPublishedPosts } from '../src/db/queries/posts';
import { saveReviewedTranslation, translationOf } from '../src/db/queries/translations';
import { savePost } from '../src/db/queries/publish';
import { autosave } from '../src/db/queries/revisions';
import { ON_DEMAND, RECURRING } from '../src/jobs/catalogue';
import { ON_DEMAND_KINDS } from '../src/jobs/kinds';
import { jobHealth, pruneFinished, recoverInterrupted, runDue } from '../src/jobs/runner';
import { renderPost } from '../src/render/publish';
import { queueTranslation, translationCost, translationState } from '../src/translate/job';
import { batches, MAX_PIECES, MAX_REQUEST_BYTES, translatorFrom, urlFor } from '../src/translate/translator';

/**
 * ⛔ #346. Against a real local server, never a stubbed function: the failures that cost
 * an evening on 2026-09-18 were rejections, and a stub only ever returns.
 */

interface Seen { url: string; method: string; headers: IncomingHttpHeaders; body: Record<string, unknown> | null }
let server: Server;
let base: string;
let seen: Seen[];
let answer: (request: Seen, response: ServerResponse) => void;

/** A stand-in that puts 译 before every run of words and leaves tags alone, as DeepL would. */
const echo = (request: Seen, response: ServerResponse) => {
  const texts = (request.body?.text ?? []) as string[];
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify({ translations: texts.map((text) => ({ detected_source_language: 'EN', text: text.replace(/(<k[^>]*>[^<]*<\/k>|<[^>]*>)|([^<]+)/g, (_, tag, words) => tag ?? `译${words}`) })) }));
};
const refuse = (status: number, message: string) => (_: Seen, response: ServerResponse) => {
  response.statusCode = status;
  response.end(JSON.stringify({ message }));
};

const purged = vi.hoisted(() => ({ urls: [] as string[], failures: [] as string[] }));
vi.mock('@/lib/cloudflare', () => ({
  purgeCloudflare: async (urls: string[]) => {
    purged.urls.push(...urls);
    return { failures: purged.failures };
  },
}));

let dir: string;
let db: Db;
let sqlite: BetterSqlite3.Database;
let id: string;
const NOW = 1_790_000_000;
const DOC = { type: 'doc', content: [
  { type: 'paragraph', content: [{ type: 'text', text: 'Read ' }, { type: 'text', text: 'my notes', marks: [{ type: 'link', attrs: { href: 'https://example.com/n' } }] }, { type: 'text', text: ' now' }] },
  { type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: 'let kept = 1' }] },
] };
const save = async (over: Record<string, unknown> = {}, at = NOW - 100) =>
  savePost(db, { slug: 'apples', locale: 'en', title: 'Apples', summary: 'About fruit', docJson: DOC, status: 'published', rendered: await renderPost(DOC), now: at, ...over } as never).id;
const row = (locale = 'zh') => sqlite.prepare('SELECT * FROM post_translations WHERE post_id = ? AND locale = ?').get(id, locale) as Record<string, unknown> | undefined;
const tick = (now = NOW) => runDue(db, [], now, ON_DEMAND);
const press = (replace = false, now = NOW) => queueTranslation(db, { postId: id, replace }, now);

beforeEach(async () => {
  purged.urls = [];
  purged.failures = [];
  seen = [];
  answer = echo;
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const record: Seen = { url: request.url!, method: request.method!, headers: request.headers, body: body ? JSON.parse(body) : null };
      seen.push(record);
      answer(record, response);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.stubEnv('DEEPL_API_KEY', 'secret-key:fx');
  vi.stubEnv('DEEPL_API_URL', base);

  dir = mkdtempSync(join(tmpdir(), 'theoria-translate-'));
  const path = join(dir, 'test.db');
  sqlite = openDatabase(path);
  applyMigrations(sqlite);
  db = createClient(path);
  id = await save();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});

describe('from the button to the stored row', () => {
  it('⭐ the whole way: queued, sent, read back, rendered, stored', async () => {
    const english = row('en');
    const post = sqlite.prepare('SELECT * FROM posts').get();
    expect(press()).toEqual({ ok: true, already: false });
    expect(translationState(db, id).job.state).toBe('working');
    expect(await tick()).toEqual({ ran: ['translate'], failed: [] });

    const zh = row()!;
    expect(zh).toMatchObject({ title: '译Apples', summary: '译About fruit', translation_status: 'machine', translation_notes: null });
    expect(zh.html).toContain('href="https://example.com/n"');
    expect(zh.html).toContain('译my notes');
    expect(zh.html).toContain('let kept = 1');
    expect(translationState(db, id)).toMatchObject({ job: { state: 'idle' }, stored: { title: "译Apples", behind: 0, problems: 0 } });

    // ⛔ The English, and the post itself, are exactly as they were.
    expect(row('en')).toEqual(english);
    expect(sqlite.prepare('SELECT * FROM posts').get()).toEqual(post);
  });

  it('⛔ no reader sees it, in the page or in search, until it is reviewed', async () => {
    press();
    await tick();
    expect(getPublishedPost(db, 'apples', 'zh')).toBeNull();
    expect(searchPublishedPosts(db, '译my', 'zh').items).toEqual([]);
    sqlite.prepare("UPDATE post_translations SET translation_status = 'reviewed' WHERE locale = 'zh'").run();
    expect(getPublishedPost(db, 'apples', 'zh')?.title).toBe('译Apples');
    expect(searchPublishedPosts(db, '译my', 'zh').items).toHaveLength(1);
  });

  it('what DeepL is actually sent', async () => {
    press();
    await tick();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: '/v2/translate', method: 'POST' });
    expect(seen[0]!.headers.authorization).toBe('DeepL-Auth-Key secret-key:fx');
    expect(seen[0]!.headers['content-type']).toBe('application/json');
    expect(seen[0]!.body).toEqual({
      text: ['Apples', 'About fruit', 'Read <m i="1">my notes</m> now'],
      context: 'Apples. About fruit',
      source_lang: 'EN', target_lang: 'ZH-HANS',
      tag_handling: 'xml', tag_handling_version: 'v2', ignore_tags: ['k'],
    });
    const english = row('en') as { title: string; summary: string; doc_json: string };
    expect(translationCost({ ...english, docJson: english.doc_json })).toBe('Apples'.length + 'About fruit'.length + 'Read <m i="1">my notes</m> now'.length);
  });

  it('⛔ a piece that lost its link is kept as words, and written down', async () => {
    answer = (_, response) => response.end(JSON.stringify({ translations: [{ text: '苹果' }, { text: '水果' }, { text: '现在读我的笔记' }] }));
    press();
    await tick();
    expect(row()!.html).toContain('现在读我的笔记');
    expect(row()!.html).not.toContain('<a ');
    expect(translationState(db, id).stored!.problems).toBe(1);
    expect(translationOf(db, id, 'zh')!.problems).toMatchObject([{ path: [0], source: 'Read my notes now', lost: [] }]);
  });
});

describe('⛔ what it refuses', () => {
  it.each(['draft', 'archived'])('a %s post is never sent', async (status) => {
    await save({ id, status });
    expect(press()).toMatchObject({ ok: false, error: expect.stringContaining('only a published post') });
    expect(seen).toEqual([]);
  });

  it('nor one unpublished between the button and the job', async () => {
    press();
    await save({ id, status: 'draft' });
    await tick();
    expect(seen).toEqual([]);
    expect(translationState(db, id).job).toMatchObject({ state: 'failed', error: expect.stringContaining('no longer published') });
  });

  it('⛔ pressing twice pays once', async () => {
    press();
    expect(press()).toEqual({ ok: true, already: true });
    await tick();
    await tick();
    expect(seen).toHaveLength(1);
    // The control: once it is done, asking again does ask again.
    expect(press(false, NOW + 60)).toEqual({ ok: true, already: false });
    await tick(NOW + 60);
    expect(seen).toHaveLength(2);
  });

  it.each(['reviewed', 'human'])('⛔ one I have read (%s) is not replaced unasked', async (status) => {
    press();
    await tick();
    sqlite.prepare("UPDATE post_translations SET translation_status = ?, title = '我的' WHERE locale = 'zh'").run(status);
    expect(press(false, NOW + 60)).toMatchObject({ ok: false, error: expect.stringContaining('already read') });
    expect(row()!.title).toBe('我的');
    // Asked, it is, and it goes back to being unread.
    press(true, NOW + 60);
    await tick(NOW + 60);
    expect(row()).toMatchObject({ title: '译Apples', translation_status: 'machine' });
  });

  it('⛔ replacing a LIVE one purges the page it was on, and one nobody could see purges nothing', async () => {
    press();
    await tick();
    expect(purged.urls).toEqual([]);
    sqlite.prepare("UPDATE post_translations SET translation_status = 'reviewed' WHERE locale = 'zh'").run();
    press(true, NOW + 60);
    await tick(NOW + 60);
    expect(purged.urls).toContain('https://blog.yoursite.example/zh/posts/apples');
    // And when the purge fails, that is said where I pressed the button.
    sqlite.prepare("UPDATE post_translations SET translation_status = 'reviewed' WHERE locale = 'zh'").run();
    purged.failures = ['no'];
    press(true, NOW + 120);
    await tick(NOW + 120);
    expect(translationState(db, id).job).toMatchObject({ state: 'failed', error: expect.stringContaining('up to an hour') });
  });

  it('⛔ nor one I edited after agreeing to replace it, while the machine was working', async () => {
    press();
    await tick();
    sqlite.prepare("UPDATE post_translations SET translation_status = 'reviewed' WHERE locale = 'zh'").run();
    press(true, NOW + 60);
    const zh = translationOf(db, id, 'zh')!;
    saveReviewedTranslation(db, { postId: id, locale: 'zh', version: zh.version, stood: 'reviewed', title: '我的', summary: '', body: null, publish: true, caughtUpTo: null, problems: [] }, NOW + 90);
    await tick(NOW + 60);
    expect(row()).toMatchObject({ title: '我的', translation_status: 'human' });
  });

  it('⛔ nor one I read while the machine was still working', async () => {
    press();
    await tick();
    press(false, NOW + 60);
    answer = (request, response) => {
      sqlite.prepare("UPDATE post_translations SET translation_status = 'reviewed', title = '我的' WHERE locale = 'zh'").run();
      echo(request, response);
    };
    await tick(NOW + 60);
    expect(row()).toMatchObject({ title: '我的', translation_status: 'reviewed' });
    expect(translationState(db, id).job).toMatchObject({ state: 'failed', error: expect.stringContaining('was not replaced') });
  });
});

describe('⛔ a failure says what went wrong, stores nothing, and never says the key', () => {
  const hang = () => undefined;
  it.each<[string, typeof answer, string]>([
    ['the key', refuse(403, 'Forbidden'), 'check DEEPL_API_KEY in .env.prod (it said: Forbidden)'],
    ['the quota', refuse(456, 'Quota exceeded'), 'used up'],
    ['too busy', refuse(429, ''), 'busy'],
    ['its own fault', refuse(503, ''), '503'],
    ['a page that is not JSON', (_, r) => { r.statusCode = 502; r.end('<html>bad gateway'); }, '502'],
    ['a dropped connection', (_, r) => void r.destroy(), 'could not reach DeepL: '],
    ['dropped half way through', (_, r) => { r.writeHead(200, { 'content-length': '9999' }); r.write('{"tra'); setTimeout(() => r.destroy(), 20); }, 'could not reach DeepL: '],
    ['a redirect', (q, r) => { if (q.url === '/moved') return echo({ ...q, body: { text: ['a', 'b', 'c'] } }, r); r.writeHead(302, { location: '/moved' }); r.end(); }, 'could not reach DeepL: '],
    ['too few answers', (_, r) => void r.end('{"translations":[{"text":"x"}]}'), '1 pieces for 3'],
    ['an answer with no text', (_, r) => void r.end('{"translations":[{},{},{}]}'), 'pieces for 3'],
  ])('%s', async (_, how, words) => {
    answer = how;
    press();
    const result = await tick();
    expect(result.failed).toHaveLength(1);
    const job = translationState(db, id).job;
    expect(job).toMatchObject({ state: 'failed', error: expect.stringContaining(words) });
    expect(JSON.stringify(job)).not.toContain('secret-key');
    expect(row()).toBeUndefined();
    // ⛔ And it is not tried again by itself.
    await tick(NOW + 3600);
    expect(seen).toHaveLength(1);
  });

  it('no answer at all', async () => {
    answer = hang;
    await expect(translatorFrom(process.env, 100)!.translate(['x'], '')).rejects.toThrow('did not answer in 0.1 seconds');
  });

  it('nobody listening', async () => {
    await expect(translatorFrom({ DEEPL_API_KEY: 'k', DEEPL_API_URL: 'http://127.0.0.1:1' })!.translate(['x'], '')).rejects.toThrow(/could not reach DeepL: .*(ECONNREFUSED|bad port)/);
  });

  it('no key', async () => {
    vi.stubEnv('DEEPL_API_KEY', '');
    expect(translatorFrom()).toBeNull();
    press();
    await tick();
    expect(translationState(db, id).job).toMatchObject({ state: 'failed', error: expect.stringContaining('DEEPL_API_KEY is empty') });
  });

  it('usage, and a usage that makes no sense', async () => {
    answer = (_, r) => void r.end('{"character_count":1200,"character_limit":500000}');
    expect(await translatorFrom()!.usage()).toEqual({ used: 1200, limit: 500_000 });
    expect(seen[0]).toMatchObject({ url: '/v2/usage', method: 'GET' });
    answer = (_, r) => void r.end('{}');
    await expect(translatorFrom()!.usage()).rejects.toThrow('did not say');
  });
});

describe('⭐ behind', () => {
  it('a changed English says so and the Chinese stays; an autosave or a re-save does not', async () => {
    press();
    await tick();
    await save({ id }, NOW + 10);
    autosave(db, { postId: id, locale: 'en', title: 'Apples!', summary: '', docJson: '{}' }, NOW + 20);
    expect(translationState(db, id).stored!.behind).toBe(0);
    await save({ id, title: 'Pears' }, NOW + 30);
    expect(translationState(db, id).stored).toMatchObject({ behind: 1, title: '译Apples' });
  });
});

describe('the runner', () => {
  it('the names health uses are the jobs there are', () => {
    expect(ON_DEMAND.map((job) => job.kind)).toEqual([...ON_DEMAND_KINDS]);
    expect(RECURRING.map((job) => job.kind)).not.toContain('translate');
  });

  it('⛔ a restart does not start it, and pay for it, again', async () => {
    press();
    sqlite.prepare("UPDATE jobs SET status = 'running'").run();
    sqlite.prepare("INSERT INTO jobs (id, kind, status) VALUES ('r', 'views', 'running')").run();
    // The control: a recurring one is put back, as before.
    expect(recoverInterrupted(db, ON_DEMAND)).toBe(1);
    expect(translationState(db, id).job).toMatchObject({ state: 'failed', error: expect.stringContaining('restarted') });
    await tick();
    expect(seen).toEqual([]);
  });

  it('⛔ a refusal is mine to see on the page, not an alarm in /api/health', async () => {
    answer = refuse(456, '');
    press();
    await tick();
    expect(jobHealth(db, NOW, ON_DEMAND_KINDS)).toMatchObject({ failed: 0, lastError: null });
    expect(jobHealth(db, NOW)).toMatchObject({ failed: 1 }); // the control: it is there to be counted
    expect(pruneFinished(db, NOW + 8 * 86_400, ON_DEMAND_KINDS)).toBe(1);
  });
});

describe('the parts', () => {
  it('the host comes from the key', () => {
    expect([urlFor('a:fx'), urlFor('a')]).toEqual(['https://api-free.deepl.com', 'https://api.deepl.com']);
  });

  it('⛔ splits by count and by bytes, losing and reordering nothing', () => {
    const many = Array.from({ length: 120 }, (_, i) => `p${i}`);
    expect(batches(many).map((b) => b.length)).toEqual([MAX_PIECES, MAX_PIECES, 20]);
    expect(batches(many).flat()).toEqual(many);
    // 20,000 characters of Chinese are 60,000 bytes: two do not fit in one request.
    const heavy = ['苹'.repeat(20_000), '果'.repeat(20_000)];
    expect(batches(heavy)).toEqual([[heavy[0]], [heavy[1]]]);
    for (const batch of batches([...many, ...heavy])) expect(Buffer.byteLength(JSON.stringify(batch))).toBeLessThanOrEqual(MAX_REQUEST_BYTES + 100);
    expect(() => batches(['苹'.repeat(40_000)])).toThrow('too long');
  });

  it('and more than one request comes back in order', async () => {
    const pieces = Array.from({ length: 60 }, (_, i) => `p${i}`);
    expect(await translatorFrom()!.translate(pieces, '')).toEqual(pieces.map((p) => `译${p}`));
    expect(seen).toHaveLength(2);
  });
});
