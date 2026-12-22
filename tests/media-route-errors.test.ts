import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * ⭐ Issue #197. Both media routes ended their catch with `throw error`, and Next
 * turns an unhandled throw into a **500 with an empty body** — so a failure that
 * knew exactly what had gone wrong reached the editor as a status code and
 * nothing else.
 *
 * ⛔ THE FIXTURE THROWS. It does not return a bad status. That distinction is
 * the whole bug: a rejected dependency takes a different branch from a `!ok`
 * response, and only the second had ever been exercised — which is also what
 * #194 turned out to be, four hours earlier.
 */

vi.mock('@/lib/assertSameOrigin', () => ({ assertSameOrigin: () => {} }));
vi.mock('@/auth/webauthn', () => ({ origin: () => 'https://blog.yoursite.example' }));
vi.mock('@/auth/requireAdmin', async () => ({
  requireAdmin: async () => undefined,
  NotAuthorisedError: class NotAuthorisedError extends Error {},
}));
vi.mock('@/media/r2', async () => {
  const actual = await vi.importActual<typeof import('../src/media/r2')>('../src/media/r2');
  return { ...actual, mediaConfig: () => ({ bucket: 'blog-media' }) };
});

const processUpload = vi.fn();
vi.mock('@/media/process', () => ({ processUpload: (...args: unknown[]) => processUpload(...args) }));

const KEY = 'posts/2026/09/01M2V6X7N8HKHAWX0KSYE0HS0X.png';

function requestFor(key = KEY): Request {
  return new Request('https://blog.yoursite.example/api/admin/media/process', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key }),
  });
}

let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  processUpload.mockReset();
  // ⚠️ Silenced AND watched: the message is returned as well as logged, and the
  // log is the half that carries the stack.
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  logged.mockRestore();
});

describe('the process route when something unexpected fails', () => {
  /**
   * ⛔ THE CONTROL, and it is half of the point. A route that answered with an
   * error whatever happened would satisfy every assertion below and be a broken
   * feature — this is the direction that says it did not.
   */
  it('⛔ a request that WORKS returns the result, with no error in it', async () => {
    processUpload.mockResolvedValue({ key: KEY, width: 1200, height: 1200, blurhash: 'L03', variants: [] });
    const { POST } = await import('../src/app/api/admin/media/process/route');

    const response = await POST(requestFor());
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.width).toBe(1200);
    expect(logged).not.toHaveBeenCalled();
  });

  /**
   * ⛔ THE BUG. `getObject` throws exactly this shape when R2 refuses a read, and
   * the whole message used to be discarded between the failure and the screen.
   */
  it('⛔ says what went wrong instead of answering with an empty 500', async () => {
    processUpload.mockRejectedValue(
      new Error('could not read posts/2026/09/x.png from blog-media: 403'),
    );
    const { POST } = await import('../src/app/api/admin/media/process/route');

    const response = await POST(requestFor());
    const body = (await response.json()) as { error?: string };

    expect(response.status).toBe(500);
    expect(body.error).toContain('preparing the image failed');
    expect(body.error).toContain('blog-media');
    expect(body.error).toContain('403');
  });

  it('⚠️ and logs it too, because the stack is worth having and not worth sending', async () => {
    processUpload.mockRejectedValue(new Error('boom'));
    const { POST } = await import('../src/app/api/admin/media/process/route');

    await POST(requestFor());
    expect(logged).toHaveBeenCalled();
  });

  it('⚠️ a thrown non-Error still produces a message rather than [object Object]', async () => {
    processUpload.mockRejectedValue('a string, because anything can be thrown');
    const { POST } = await import('../src/app/api/admin/media/process/route');

    const body = (await (await POST(requestFor())).json()) as { error?: string };
    expect(body.error).toContain('a string, because anything can be thrown');
  });

  /**
   * ⛔ The named classes keep their own statuses. A catch-all that swallowed
   * these into 500 would lose the difference between "this image cannot be used"
   * and "this deployment is broken" — which is the only reason they are separate
   * classes at all.
   */
  it('⛔ VariantsRejected is still 422, not swallowed into the catch-all', async () => {
    const { VariantsRejected } = await import('../src/media/variants');
    processUpload.mockRejectedValue(
      new VariantsRejected('too-small', '200px wide is below the 320px smallest variant'),
    );
    const { POST } = await import('../src/app/api/admin/media/process/route');

    const response = await POST(requestFor());
    const body = (await response.json()) as { error?: string; reason?: string };

    expect(response.status).toBe(422);
    expect(body.reason).toBe('too-small');
  });

  it('⛔ MediaNotConfigured is still 503, because the code is fine and the box is not', async () => {
    const { MediaNotConfigured } = await import('../src/media/r2');
    processUpload.mockRejectedValue(new MediaNotConfigured(['MEDIA_R2_BUCKET']));
    const { POST } = await import('../src/app/api/admin/media/process/route');

    expect((await POST(requestFor())).status).toBe(503);
  });

  it('and a key this service never minted is still refused before any work', async () => {
    const { POST } = await import('../src/app/api/admin/media/process/route');

    const response = await POST(requestFor('../../etc/passwd'));
    expect(response.status).toBe(400);
    expect(processUpload).not.toHaveBeenCalled();
  });
});
