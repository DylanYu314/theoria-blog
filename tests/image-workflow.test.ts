import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * ⭐ `:latest` must mean "passed every guard", because that is what anything
 * downstream reads it as - including the droplet's auto-deploy timer (#60),
 * which pulls that tag and has no other way to know.
 *
 * ⛔ It used to be applied by the build step, before the health check and both
 * guards had run. A red workflow still left `:latest` pointing at the image
 * that failed. Harmless while deploying was a human reading the run; a deployer
 * removes that human. Issue #59.
 *
 * The assertions here are about ORDER, which is the whole mechanism. "The
 * tagging step exists" is not "the tagging step runs last".
 */

const workflow = readFileSync('.github/workflows/image.yml', 'utf8');
const doc = parse(workflow) as {
  jobs: { build: { steps: { name?: string; uses?: string; run?: string; with?: Record<string, unknown>; if?: string }[] } };
};
const steps = doc.jobs.build.steps;

const indexOfStep = (needle: string) =>
  steps.findIndex((s) => (s.name ?? s.uses ?? '').includes(needle));

describe('the image workflow', () => {
  it('⛔ found the steps it is about to reason over - the control', () => {
    // A renamed step would make every ordering assertion below trivially true,
    // and that is indistinguishable from a workflow with the right order.
    for (const needle of [
      'build-push-action',
      'run the pushed image and check its health',
      'guard 1',
      'guard 2',
      'tag :latest',
    ]) {
      expect(indexOfStep(needle), `step not found: ${needle}`).toBeGreaterThan(-1);
    }
  });

  it('⛔ the build step does NOT push :latest', () => {
    const build = steps[indexOfStep('build-push-action')]!;
    const tags = String(build.with?.tags ?? '');
    expect(tags).toContain('sha-');
    expect(tags, 'the build step still tags :latest, before anything is verified').not.toContain(
      ':latest',
    );
  });

  it('⭐ :latest is tagged AFTER the health check and both guards', () => {
    const latest = indexOfStep('tag :latest');
    expect(latest).toBeGreaterThan(indexOfStep('run the pushed image and check its health'));
    expect(latest).toBeGreaterThan(indexOfStep('guard 1'));
    expect(latest).toBeGreaterThan(indexOfStep('guard 2'));
  });

  it('⛔ the tagging step has no `if: always()`', () => {
    /**
     * The entire mechanism is a step's DEFAULT behaviour: run only if every
     * previous step succeeded. An `if: always()` here would reintroduce the bug
     * in a form that looks deliberate, and it would look like the teardown step
     * immediately above it, which legitimately needs one.
     */
    const latest = steps[indexOfStep('tag :latest')]!;
    expect(latest.if).toBeUndefined();
  });

  it('the teardown still runs even when a guard fails', () => {
    // The control for the assertion above: `if: always()` is right THERE, and
    // wrong one step later. Both are asserted so neither is copied to the other.
    const teardown = steps[indexOfStep('stop the probe container')]!;
    expect(teardown.if).toBe('always()');
  });

  it('⛔ verifies the tag by fetching the digest, not by reading an exit code', () => {
    const latest = steps[indexOfStep('tag :latest')]!;
    expect(latest.run).toContain('imagetools inspect');
    expect(latest.run).toContain('Manifest.Digest');
  });

  it('re-tags rather than rebuilding, so the digest is the one that was tested', () => {
    const latest = steps[indexOfStep('tag :latest')]!;
    expect(latest.run).toContain('imagetools create');
    // ⚠️ A second `docker build` here would produce a DIFFERENT image with the
    // same tag - one that no guard has ever run against.
    expect(latest.run).not.toMatch(/docker\s+build\b/);
  });

  it('guard 1 and guard 2 both run against the container', () => {
    // Belt and braces with their own wiring tests, so this file fails loudly if
    // a guard is dropped from the workflow while :latest keeps being tagged.
    expect(workflow).toContain('src/guards/cli-publish-without-rebuild.ts');
    expect(workflow).toContain('src/guards/cli-admin-routes.ts');
  });
});
