import { guardPublishWithoutRebuild } from './publish-without-rebuild';
import type { HealthSnapshot } from './publish-without-rebuild';

/**
 * ⭐ Guard 1, run against a RUNNING CONTAINER.
 *
 * ⚠️ A measurement is only valid in the environment it was taken in. The
 * no-rebuild property depends on the image - on `next build` having produced no
 * frozen routes, on the entrypoint, on the standalone server. So this runs
 * against the built image, never against `npm run dev`, which will happily
 * serve a route the production build would have baked.
 *
 *   BASE_URL=http://127.0.0.1:3000 SESSION_TOKEN=… npx tsx src/guards/cli-publish-without-rebuild.ts
 *
 * SESSION_TOKEN is minted directly in the container's database by the caller.
 * ⛔ Deliberately NOT a back door shipped in the image: the guard's job is to
 * prove that publishing does not rebuild, and guard 2 (#40) is what proves the
 * routes are guarded. Baking a token-for-tests into the production image to
 * save the caller three lines would weaken the thing guard 2 measures.
 */

const BASE_URL = (process.env.BASE_URL ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
const SESSION_TOKEN = process.env.SESSION_TOKEN ?? '';
const SESSION_COOKIE = '__Host-blog_session';

/** A run is stamped so repeated runs against one container cannot collide. */
const stamp = Date.now();
const PUBLISHED_SLUG = `guard1-published-${stamp}`;
const DRAFT_SLUG = `guard1-draft-${stamp}`;
const TITLE = `Guard 1 published ${stamp}`;
const DRAFT_TITLE = `Guard 1 draft ${stamp}`;

const doc = (text: string) =>
  JSON.stringify({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });

async function health(): Promise<HealthSnapshot> {
  const response = await fetch(`${BASE_URL}/api/health`);
  return (await response.json()) as HealthSnapshot;
}

async function publish(slug: string, title: string, status: 'published' | 'draft') {
  const response = await fetch(`${BASE_URL}/api/admin/posts`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: `${SESSION_COOKIE}=${SESSION_TOKEN}`,
    },
    body: JSON.stringify({ slug, title, summary: 'Written by guard 1.', docJson: doc(title), status }),
  });
  if (!response.ok) {
    throw new Error(`publishing ${status} post failed: ${response.status} ${await response.text()}`);
  }
}

async function get(path: string) {
  const response = await fetch(`${BASE_URL}${path}`);
  return { status: response.status, body: await response.text() };
}

async function main() {
  if (!SESSION_TOKEN) throw new Error('SESSION_TOKEN is required');

  const before = await health();

  // ⛔ The draft is published FIRST. If it came second, a guard that crashed
  // after the published post would skip the control entirely and the run would
  // look like it merely errored rather than like it never checked.
  await publish(DRAFT_SLUG, DRAFT_TITLE, 'draft');
  await publish(PUBLISHED_SLUG, TITLE, 'published');

  const post = await get(`/posts/${PUBLISHED_SLUG}`);
  const draft = await get(`/posts/${DRAFT_SLUG}`);
  const after = await health();

  const verdict = guardPublishWithoutRebuild({ before, after, post, draft, title: TITLE });

  console.log('guard 1 - publish-without-rebuild');
  console.log(`  base url     ${BASE_URL}`);
  console.log(`  commit       ${String(before.commit)} -> ${String(after.commit)}`);
  console.log(`  startedAt    ${String(before.startedAt)} -> ${String(after.startedAt)}`);
  console.log(`  posts        ${String(before.posts)} -> ${String(after.posts)}`);
  console.log(`  published    ${post.status}  /posts/${PUBLISHED_SLUG}`);
  console.log(`  draft        ${draft.status}  /posts/${DRAFT_SLUG}   (control, must be 404)`);
  console.log('');
  for (const check of verdict.checked) console.log(`  PASS  ${check}`);
  for (const finding of verdict.findings) console.log(`  FAIL  ${finding.check}: ${finding.detail}`);

  if (!verdict.ok) {
    console.error('\nguard 1 FAILED');
    process.exit(1);
  }
  console.log('\nguard 1 passed: publishing changed nothing about the running image');
}

main().catch((error) => {
  console.error('guard 1 could not run:', error instanceof Error ? error.message : error);
  process.exit(1);
});
