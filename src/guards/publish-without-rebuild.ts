/**
 * ⭐ GUARD 1 — publish-without-rebuild. The headline guard, and the gate: no
 * later phase starts until this is green.
 *
 * ## What it is for
 *
 * Two tests that both pass can still describe a site where clicking Publish
 * does nothing visible. "Publish writes a row" and "the page renders a
 * published row" are each true of a broken system where the page was frozen at
 * build time and the row is never read. Neither test is wrong; the JOIN between
 * them is what nobody checked.
 *
 * So this asserts the join, against a running container:
 *
 *   1. record /api/health's `commit` AND `startedAt`
 *   2. publish a post through the admin API
 *   3. GET /posts/<slug> returns 200 WITH THE TITLE IN THE BODY
 *   4. re-read health: `commit` and `startedAt` both unchanged
 *
 * `commit` unchanged proves nothing rebuilt. `startedAt` unchanged proves
 * nothing restarted. Both are needed: a redeploy moves the first, a crash-loop
 * moves only the second.
 *
 * ⛔ THE CONTROL: a draft created in the same run must 404. If the published
 * post and the draft both return 200, the probe is matching a generic fallback
 * page and has measured nothing at all.
 *
 * ⚠️ The verdict is a pure function so it can be tested without a container -
 * the same shape as the drift check. A guard whose logic only runs inside CI
 * is a guard whose logic is never tested.
 */

export interface HealthSnapshot {
  commit?: unknown;
  startedAt?: unknown;
  posts?: unknown;
}

export interface GuardInput {
  before: HealthSnapshot;
  after: HealthSnapshot;
  /** The published post's page. */
  post: { status: number; body: string };
  /** ⛔ The control: a draft created in the same run. */
  draft: { status: number };
  /** The exact title that was published, which must appear in the body. */
  title: string;
}

export interface Finding {
  check: string;
  detail: string;
}

export interface Verdict {
  ok: boolean;
  findings: Finding[];
  checked: string[];
}

export function guardPublishWithoutRebuild(input: GuardInput): Verdict {
  const findings: Finding[] = [];
  const checked: string[] = [];

  const fail = (check: string, detail: string) => findings.push({ check, detail });
  const pass = (check: string) => checked.push(check);

  /**
   * ⛔ Before anything else: the health fields must EXIST. Comparing two
   * undefined values succeeds, and would report "nothing rebuilt" about a
   * response that was not health at all - a 502 from the proxy, say. I made
   * exactly this mistake by hand with a missing `jq`, and it printed a
   * confident green result while comparing two empty strings.
   */
  for (const field of ['commit', 'startedAt'] as const) {
    if (typeof input.before[field] !== 'string' || input.before[field] === '') {
      fail('health-is-readable', `before.${field} is missing or not a string`);
    }
    if (typeof input.after[field] !== 'string' || input.after[field] === '') {
      fail('health-is-readable', `after.${field} is missing or not a string`);
    }
  }
  if (findings.length === 0) pass('health-is-readable');

  // 3. The post must be visible, with its title in the body.
  if (input.post.status !== 200) {
    fail('published-post-is-visible', `GET the post returned ${input.post.status}, expected 200`);
  } else if (!input.post.body.includes(input.title)) {
    // ⚠️ A 200 alone is not evidence: a catch-all page returns 200 too. The
    // title in the body is what makes it this post rather than some page.
    fail('published-post-is-visible', `the post returned 200 but the body does not contain "${input.title}"`);
  } else {
    pass('published-post-is-visible');
  }

  /**
   * ⛔ THE CONTROL. Without it, every assertion above is satisfied by a server
   * that returns the same 200 page for every URL.
   */
  if (input.draft.status !== 404) {
    fail(
      'draft-control',
      `a draft returned ${input.draft.status}, expected 404 - if the published post also returned 200, this probe is matching a generic page and has measured nothing`,
    );
  } else {
    pass('draft-control');
  }

  // 4. Nothing rebuilt, nothing restarted.
  if (input.before.commit !== input.after.commit) {
    fail('nothing-rebuilt', `commit moved from ${String(input.before.commit)} to ${String(input.after.commit)}`);
  } else {
    pass('nothing-rebuilt');
  }

  if (input.before.startedAt !== input.after.startedAt) {
    fail('nothing-restarted', `startedAt moved from ${String(input.before.startedAt)} to ${String(input.after.startedAt)}`);
  } else {
    pass('nothing-restarted');
  }

  /**
   * ⚠️ A second control, and the one that catches a probe which published
   * nothing at all. If the post count did not move, "commit unchanged" is true
   * for the boring reason that nothing happened.
   */
  const before = Number(input.before.posts ?? NaN);
  const after = Number(input.after.posts ?? NaN);
  if (!Number.isFinite(before) || !Number.isFinite(after)) {
    fail('a-post-really-was-published', 'health did not report a post count');
  } else if (after <= before) {
    fail(
      'a-post-really-was-published',
      `post count did not increase (${before} -> ${after}); "nothing rebuilt" would be true because nothing happened`,
    );
  } else {
    pass('a-post-really-was-published');
  }

  return { ok: findings.length === 0, findings, checked };
}
