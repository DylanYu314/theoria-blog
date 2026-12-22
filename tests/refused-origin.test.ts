import { globSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * ⭐ #314. A refused origin says which origin it got and which it wanted.
 *
 * ⛔ The actions and routes are FOUND, not listed, so the next one that answers a bare
 * "bad request" fails here without anybody remembering to add it.
 */

const state = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => state.headers, cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));

/** ⚠️ Reached only when the origin was accepted — which is how the control below knows. */
const PASSED = 'the origin was accepted';
vi.mock('@/auth/requireAdmin', () => ({
  NotAuthorisedError: class extends Error {},
  requireAdmin: async () => {
    throw new Error(PASSED);
  },
}));

const WRONG = 'http://localhost:3100';
const OURS = 'https://blog.yoursite.example';

/**
 * ⛔ #379. Found by what they ARE, never by whether they already call the check: this used
 * to keep only the routes that mentioned it, so the one that forgot was the one skipped.
 */
const actionFiles = globSync('src/**/*.{ts,tsx}').filter((f) => /^\s*['"]use server['"]/.test(readFileSync(f, 'utf8')));
/** ⚠️ Not the same check. recordView wants Sec-Fetch-Site to say same-origin, and answers 204 either way (views.test.ts). */
const STRICTER = 'src/app/api/v/route.ts';
const routeFiles = globSync('src/app/**/route.ts').filter((f) => f !== STRICTER);

const actions: [string, (...args: unknown[]) => Promise<unknown>][] = [];
for (const file of actionFiles) {
  for (const [name, value] of Object.entries(await import(/* @vite-ignore */ `../${file}`))) {
    if (typeof value === 'function') actions.push([name, value as (typeof actions)[number][1]]);
  }
}
const routes: [string, (request: Request) => Promise<Response>, string][] = [];
for (const file of routeFiles) {
  const handlers = (await import(/* @vite-ignore */ `../${file}`)) as Record<string, (request: Request) => Promise<Response>>;
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    if (handlers[method]) routes.push([`${method} ${file.replace('src/app', '').replace('/route.ts', '')}`, handlers[method], method]);
  }
}

beforeEach(() => {
  vi.stubEnv('BLOG_DOMAIN', 'blog.yoursite.example');
  state.headers = new Headers({ origin: WRONG });
});

it('⛔ the control: there are actions and routes to look at', () => {
  expect(actions.map(([name]) => name)).toEqual(expect.arrayContaining(['publishAction', 'saveFolderAction', 'createPreviewLinkAction']));
  expect(actions.length).toBeGreaterThanOrEqual(13);
  expect(routes.length).toBeGreaterThanOrEqual(9);
});

describe('a wrong origin', () => {
  it.each(actions)('%s refuses, naming both', async (_name, action) => {
    const answer = (await action()) as { ok: boolean; error: string };
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain(WRONG);
    expect(answer.error).toContain(OURS);
  });

  it.each(routes)('%s refuses, naming both', async (_name, route, method) => {
    const response = await route(new Request(`${OURS}/x`, { method, headers: { origin: WRONG } }));
    expect(response.status).toBeGreaterThanOrEqual(400);
    const body = await response.text();
    expect(body).toContain(WRONG);
    expect(body).toContain(`expected ${OURS}`);
  });
});

/** ⛔ The other direction: a check that always refused would pass everything above. */
describe('the right origin gets past the check', () => {
  it.each(actions)('%s', async (_name, action) => {
    state.headers = new Headers({ origin: OURS });
    await expect(action()).rejects.toThrow(PASSED);
  });
});
