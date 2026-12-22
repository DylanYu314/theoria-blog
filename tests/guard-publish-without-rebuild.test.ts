import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { guardPublishWithoutRebuild } from '../src/guards/publish-without-rebuild';
import type { GuardInput } from '../src/guards/publish-without-rebuild';

/**
 * ⭐ Guard 1's verdict logic, tested without a container.
 *
 * ⚠️ A guard whose logic only ever runs inside CI is a guard whose logic is
 * never tested - the same reason droplet-drift.yml's verdict is a function.
 * These tests are about whether the guard can DETECT each failure; the guard
 * itself then runs against the built image.
 */

const TITLE = 'Guard 1 probe post';

/** A run in which everything is as it should be. */
const passing = (): GuardInput => ({
  before: { commit: 'abc1234', startedAt: '2026-09-15T10:00:00.000Z', posts: 3 },
  after: { commit: 'abc1234', startedAt: '2026-09-15T10:00:00.000Z', posts: 4 },
  post: { status: 200, body: `<h1>${TITLE}</h1>` },
  draft: { status: 404 },
  title: TITLE,
});

const failed = (v: ReturnType<typeof guardPublishWithoutRebuild>, check: string) =>
  v.findings.some((f) => f.check === check);

describe('⛔ the passing case - the control', () => {
  it('passes when nothing rebuilt, the post is visible and the draft 404s', () => {
    // Without this, a guard that failed everything would satisfy every
    // detection test below and would block every deploy forever.
    const verdict = guardPublishWithoutRebuild(passing());
    expect(verdict.findings).toEqual([]);
    expect(verdict.ok).toBe(true);
  });

  it('says which checks it actually ran', () => {
    // ⚠️ A verdict that ran zero checks also has zero findings. The list of
    // checks performed is what tells those two apart.
    const verdict = guardPublishWithoutRebuild(passing());
    expect(verdict.checked).toEqual(
      expect.arrayContaining([
        'health-is-readable',
        'published-post-is-visible',
        'draft-control',
        'nothing-rebuilt',
        'nothing-restarted',
        'a-post-really-was-published',
      ]),
    );
  });
});

describe('nothing rebuilt', () => {
  it('fails when commit moved', () => {
    const verdict = guardPublishWithoutRebuild({
      ...passing(),
      after: { commit: 'def5678', startedAt: '2026-09-15T10:00:00.000Z', posts: 4 },
    });
    expect(failed(verdict, 'nothing-rebuilt')).toBe(true);
    expect(verdict.ok).toBe(false);
  });

  it('fails when startedAt moved, even though commit did not', () => {
    // ⚠️ A restart without a rebuild - a crash loop, or `compose up` on the same
    // image. Checking only commit would call that a pass.
    const verdict = guardPublishWithoutRebuild({
      ...passing(),
      after: { commit: 'abc1234', startedAt: '2026-09-15T11:30:00.000Z', posts: 4 },
    });
    expect(failed(verdict, 'nothing-restarted')).toBe(true);
  });
});

describe('the published post', () => {
  it('fails when the post 404s', () => {
    const verdict = guardPublishWithoutRebuild({ ...passing(), post: { status: 404, body: '' } });
    expect(failed(verdict, 'published-post-is-visible')).toBe(true);
  });

  it('⛔ fails on a 200 whose body does not contain the title', () => {
    // A catch-all page returns 200 too. The title in the body is what makes it
    // THIS post rather than some page.
    const verdict = guardPublishWithoutRebuild({
      ...passing(),
      post: { status: 200, body: '<h1>Your Name&rsquo;s Blog</h1><p>Nothing published yet.</p>' },
    });
    expect(failed(verdict, 'published-post-is-visible')).toBe(true);
  });
});

describe('⛔ the draft control', () => {
  it('fails when a draft returns 200', () => {
    // The single most important assertion in this file. If the published post
    // and the draft both return 200, the probe is matching a generic fallback
    // and has measured nothing at all.
    const verdict = guardPublishWithoutRebuild({ ...passing(), draft: { status: 200 } });
    expect(failed(verdict, 'draft-control')).toBe(true);
    expect(verdict.ok).toBe(false);
  });

  it('fails when a draft returns 403, which would confirm the slug exists', () => {
    const verdict = guardPublishWithoutRebuild({ ...passing(), draft: { status: 403 } });
    expect(failed(verdict, 'draft-control')).toBe(true);
  });

  it('⚠️ catches the specific case where BOTH return 200', () => {
    const verdict = guardPublishWithoutRebuild({
      ...passing(),
      post: { status: 200, body: `<h1>${TITLE}</h1>` },
      draft: { status: 200 },
    });
    // The post check passes; only the control catches this. That asymmetry is
    // the whole reason the control exists.
    expect(failed(verdict, 'published-post-is-visible')).toBe(false);
    expect(failed(verdict, 'draft-control')).toBe(true);
    expect(verdict.ok).toBe(false);
  });
});

describe('⛔ health has to be readable before it can be compared', () => {
  it('fails when a field is missing rather than reporting them equal', () => {
    // Comparing two undefined values SUCCEEDS. I made exactly this mistake by
    // hand when jq was missing: the check printed a confident green result
    // while comparing two empty strings.
    const verdict = guardPublishWithoutRebuild({
      ...passing(),
      before: { posts: 3 },
      after: { posts: 4 },
    });
    expect(failed(verdict, 'health-is-readable')).toBe(true);
    expect(verdict.ok).toBe(false);
  });

  it('fails on an empty string, which also compares equal', () => {
    const verdict = guardPublishWithoutRebuild({
      ...passing(),
      before: { commit: '', startedAt: '', posts: 3 },
      after: { commit: '', startedAt: '', posts: 4 },
    });
    expect(failed(verdict, 'health-is-readable')).toBe(true);
  });

  it('fails when the response was not health at all', () => {
    const verdict = guardPublishWithoutRebuild({
      ...passing(),
      before: {},
      after: {},
    });
    expect(verdict.ok).toBe(false);
  });
});

describe('⚠️ the second control - a post really was published', () => {
  it('fails when the post count did not move', () => {
    // Otherwise "commit unchanged" is true for the boring reason that the probe
    // published nothing.
    const verdict = guardPublishWithoutRebuild({
      ...passing(),
      after: { commit: 'abc1234', startedAt: '2026-09-15T10:00:00.000Z', posts: 3 },
    });
    expect(failed(verdict, 'a-post-really-was-published')).toBe(true);
  });

  it('fails when health reports no post count', () => {
    const verdict = guardPublishWithoutRebuild({
      ...passing(),
      before: { commit: 'abc1234', startedAt: '2026-09-15T10:00:00.000Z' },
      after: { commit: 'abc1234', startedAt: '2026-09-15T10:00:00.000Z' },
    });
    expect(failed(verdict, 'a-post-really-was-published')).toBe(true);
  });
});

describe('a finding says what to do about it', () => {
  it('names the numbers rather than saying "failed"', () => {
    const verdict = guardPublishWithoutRebuild({
      ...passing(),
      after: { commit: 'def5678', startedAt: '2026-09-15T10:00:00.000Z', posts: 4 },
    });
    const finding = verdict.findings.find((f) => f.check === 'nothing-rebuilt')!;
    expect(finding.detail).toContain('abc1234');
    expect(finding.detail).toContain('def5678');
  });

  it('the draft finding explains what a 200 would mean', () => {
    const verdict = guardPublishWithoutRebuild({ ...passing(), draft: { status: 200 } });
    const finding = verdict.findings.find((f) => f.check === 'draft-control')!;
    expect(finding.detail).toContain('measured nothing');
  });
});

// ---------------------------------------------------------------------------
// ⭐ The guard has to actually RUN somewhere
// ---------------------------------------------------------------------------

describe('guard 1 is wired into CI', () => {
  const workflow = readFileSync('.github/workflows/image.yml', 'utf8');

  /**
   * ⚠️ "Assert the wiring, not the ingredients." Everything above tests that the
   * verdict function can detect each failure. None of it would notice the guard
   * being removed from the workflow, and a guard that never runs is
   * indistinguishable from a guard that always passes.
   */
  it('image.yml invokes the guard', () => {
    expect(workflow).toContain('src/guards/cli-publish-without-rebuild.ts');
  });

  it('it runs against the container, not a dev server', () => {
    // A measurement is only valid in the environment it was taken in. The
    // no-rebuild property depends on the image.
    expect(workflow).toContain('docker exec probe');
    expect(workflow).not.toContain('npm run dev');
  });

  it('⛔ the container is still running when the guard runs', () => {
    /**
     * The health check used to end with `docker rm -f probe`; if it still did,
     * the guard would fetch nothing and fail for the wrong reason.
     *
     * ⚠️ My first version of this compared the POSITIONS of three step names,
     * and it passed with `docker rm -f probe` put back inside the health step -
     * because adding a line there moves none of those three names. Found by
     * making exactly that change and watching all 20 tests stay green.
     *
     * So it inspects the REGION between the two steps instead, which is the
     * thing that actually has to be free of a teardown.
     */
    const healthStep = workflow.indexOf('run the pushed image and check its health');
    const guardStep = workflow.indexOf('guard 1 - publishing must not rebuild');
    const teardown = workflow.indexOf('stop the probe container');

    expect(healthStep).toBeGreaterThan(-1);
    expect(guardStep).toBeGreaterThan(healthStep);
    expect(teardown).toBeGreaterThan(guardStep);

    const between = workflow.slice(healthStep, guardStep);
    expect(between, 'the container is destroyed before guard 1 can use it').not.toMatch(
      /docker\s+rm\b/,
    );
  });

  it('the teardown runs even when the guard fails', () => {
    // Otherwise a failing guard leaves a container behind on the runner.
    const teardown = workflow.slice(workflow.indexOf('stop the probe container'));
    expect(teardown).toContain('if: always()');
  });
});
