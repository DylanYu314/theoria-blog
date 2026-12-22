import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MEDIA_ENV,
  MediaNotConfigured,
  checkScope,
  endpoint,
  mediaConfig,
  publicUrl,
  scopeVerdict,
} from '../src/media/r2';

/**
 * ⭐ Issue #109. The media bucket gets its own token, and §2.4 is blunt about
 * why: Litestream's credential is the only thing between me and losing the
 * database. A media token that could also write there would put every image
 * upload one bug away from the backups.
 *
 * ⛔ So the thing under test is not "can it write" — it is "does it REFUSE".
 */

const ENV = {
  R2_ACCOUNT_ID: 'acct123',
  MEDIA_R2_ACCESS_KEY_ID: 'key',
  MEDIA_R2_SECRET_ACCESS_KEY: 'secret',
  MEDIA_R2_BUCKET: 'blog-media',
  MEDIA_R2_PUBLIC_HOST: 'img.yoursite.example',
};

const probe = (what: string, status: number) => ({ what, status, ok: status < 400 });

describe('the verdict', () => {
  /**
   * ⭐ Exhaustive, because this one line IS the issue. Every other test here
   * could pass while this said "scoped" about a token that can read the
   * backups.
   */
  it.each([
    ['writes work, backup refuses', [200, 200, 204], 403, true],
    ['⛔ writes work, backup ALLOWS', [200, 200, 204], 200, false],
    ['writes fail, backup refuses', [403, 200, 204], 403, false],
    ['⛔ both wrong', [403, 403, 403], 200, false],
    ['a 404 from the backup is still not a refusal', [200, 200, 204], 404, true],
  ] as const)('%s', (_name, allowed, deniedStatus, expected) => {
    const result = scopeVerdict(
      allowed.map((s, i) => probe(`allowed ${i}`, s)),
      probe('denied', deniedStatus),
    );
    expect(result).toBe(expected);
  });

  /**
   * ⛔ THE EMPTIEST FALSE POSITIVE. `[].every(...)` is true, so without the
   * explicit guard a run that made NO probes at all would report a correctly
   * scoped token. That is the shape of every bad control in this project.
   */
  it('a run that probed nothing does not pass', () => {
    expect(scopeVerdict([], probe('denied', 403))).toBe(false);
  });
});

describe('the configuration', () => {
  it('⛔ the control - a complete environment is accepted', () => {
    // Without this, "missing vars throw" passes against a function that throws
    // unconditionally.
    const config = mediaConfig(ENV);
    expect(config.bucket).toBe('blog-media');
    expect(config.publicHost).toBe('img.yoursite.example');
  });

  it.each(MEDIA_ENV)('throws when %s is missing, and names it', (name) => {
    const partial = { ...ENV, [name]: '' };
    try {
      mediaConfig(partial);
      expect.unreachable(`${name} missing did not throw`);
    } catch (error) {
      expect(error).toBeInstanceOf(MediaNotConfigured);
      expect((error as MediaNotConfigured).missing).toContain(name);
    }
  });

  /**
   * ⚠️ Whitespace-only counts as missing. A variable left as `MEDIA_R2_BUCKET= `
   * in a hand-edited .env.prod is absent, and treating it as present produces a
   * 403 from R2 that reads as "the token is wrong" — sending me to Cloudflare to
   * debug a credential that simply is not there.
   */
  it('treats a whitespace-only value as missing', () => {
    expect(() => mediaConfig({ ...ENV, MEDIA_R2_SECRET_ACCESS_KEY: '   ' })).toThrow(
      MediaNotConfigured,
    );
  });

  it('builds the S3 endpoint from the account, not the public host', () => {
    expect(endpoint(mediaConfig(ENV))).toBe('https://acct123.r2.cloudflarestorage.com');
  });

  /** ⚠️ The public URL is the CDN hostname. Signing is for the other one. */
  it('builds public urls on the public host', () => {
    expect(publicUrl(mediaConfig(ENV), 'a/b.png')).toBe('https://img.yoursite.example/a/b.png');
  });

  it('percent-encodes each path segment but keeps the slashes', () => {
    expect(publicUrl(mediaConfig(ENV), 'a b/c&d.png')).toBe('https://img.yoursite.example/a%20b/c%26d.png');
  });
});

describe('the probes it actually makes', () => {
  afterEach(() => vi.unstubAllGlobals());

  /**
   * ⛔ The denial probe must be a LIST, never a write. If the token turns out to
   * be over-scoped, a PUT would prove the point by leaving a stray object in the
   * backup bucket.
   */
  it('never sends a write to the backup bucket', async () => {
    const seen: { method: string; url: string }[] = [];
    vi.stubGlobal('fetch', async (input: Request | string, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.url;
      const method = (typeof input === 'string' ? init?.method : input.method) ?? 'GET';
      seen.push({ method, url });
      return new Response('', { status: url.includes('blog-litestream') ? 403 : 200 });
    });

    const result = await checkScope(mediaConfig(ENV), 'blog-litestream', 1000);
    expect(result.pass).toBe(true);

    const backup = seen.filter((r) => r.url.includes('blog-litestream'));
    expect(backup.length, 'the backup bucket was never probed at all').toBe(1);
    expect(backup[0]!.method).toBe('GET');
    expect(backup[0]!.url).toContain('list-type=2');

    // ⭐ And the media bucket really was written to, or "no writes to backup" is
    // true of a check that made no writes anywhere.
    expect(seen.some((r) => r.method === 'PUT' && r.url.includes('blog-media'))).toBe(true);
  });

  it('reports over-scope when the backup bucket answers', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 200 }));
    const result = await checkScope(mediaConfig(ENV), 'blog-litestream', 1000);
    expect(result.pass).toBe(false);
    expect(result.denied.ok).toBe(true);
  });
});

/**
 * ⛔ A MECHANISM WITH NO WAY IN IS NOT A FEATURE.
 *
 * The scope check can only run where the credential is, and that is `.env.prod`
 * on the droplet — which has no repo, no tsx and no `src/`. This project has
 * built something correct and unreachable four times in one day before, and
 * twice the cause was the same fact.
 *
 * ⚠️ These read the Dockerfile and package.json rather than the running image,
 * so they prove the command is *wired*, not that it *works*. What proves it
 * works is running it: `docker exec blog-prod-web-1 node /app/r2-scope-check.cjs`.
 */
describe('the scope check reaches the droplet', () => {
  const dockerfile = readFileSync('Dockerfile', 'utf8');
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
    scripts: Record<string, string>;
    dependencies?: Record<string, string>;
  };

  it('is bundled by the build stage', () => {
    expect(pkg.scripts['build:r2-scope']).toContain('src/media/cli-r2-scope.ts');
    expect(dockerfile).toContain('build:r2-scope');
  });

  it('and copied into the runtime image', () => {
    expect(dockerfile).toContain('r2-scope-check.cjs');
  });

  /**
   * ⛔ The control: the assertions above are string searches, and a string
   * search that matches nothing looks identical to one that matches. This is a
   * name the Dockerfile must NOT contain.
   */
  it('and the Dockerfile search can miss', () => {
    expect(dockerfile).not.toContain('r2-scope-check-that-does-not-exist.cjs');
  });

  /** ⚠️ aws4fetch signs the requests, so it ships. Not a devDependency. */
  it('the signer is a runtime dependency', () => {
    expect(pkg.dependencies?.aws4fetch, 'aws4fetch is not a runtime dependency').toBeTruthy();
  });
});
