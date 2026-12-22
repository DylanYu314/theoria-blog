import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { checkBuiltSecrets, fakeFor, variableNames } from '../src/guards/built-secrets';

/** ⭐ #380. Guard 6: the verdict here, the real build in ci.yml. */

const names = variableNames(readFileSync('deploy/.env.prod.example', 'utf8'));
const check = (built: Record<string, string>) => checkBuiltSecrets(names, Object.keys(built), (file) => built[file]!);
const HEALTHY = { 'routes-manifest.json': `img-src 'self' https://${fakeFor('MEDIA_R2_PUBLIC_HOST')}` };

it('the names come from the example file', () => {
  expect(names).toEqual(expect.arrayContaining(['BLOG_ENROLMENT_TOKEN', 'CLOUDFLARE_API_TOKEN', 'R2_SECRET_ACCESS_KEY', 'MEDIA_R2_SECRET_ACCESS_KEY', 'DEEPL_API_KEY']));
});

describe('the verdict', () => {
  it('⛔ the control: a build with only the public one passes', () => {
    expect(check(HEALTHY).findings).toEqual([]);
  });

  it.each(names.filter((name) => name !== 'MEDIA_R2_PUBLIC_HOST'))('%s in the build fails, and says where', (name) => {
    expect(check({ ...HEALTHY, 'static/chunk.js': `x="${fakeFor(name)}"` }).findings).toEqual([`${name} is in static/chunk.js`]);
  });

  it('⛔ a build made without the fakes is not a pass', () => {
    expect(check({ 'a.js': 'nothing' }).findings[0]).toContain('MEDIA_R2_PUBLIC_HOST was not found');
    expect(check({}).ok).toBe(false);
  });

  it('⛔ an example file that could not be read is not a pass', () => {
    expect(checkBuiltSecrets([], [], () => '').ok).toBe(false);
  });
});

it('⛔ ci.yml builds with the fakes, and reads the build after it', () => {
  const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as { jobs: { check: { steps: { run?: string }[] } } };
  const at = (text: string) => ci.jobs.check.steps.findIndex((step) => step.run?.includes(text));
  expect(at('guard:secrets -- --fakes')).toBeGreaterThan(-1);
  expect(at('npm run build')).toBeGreaterThan(at('guard:secrets -- --fakes'));
  expect(ci.jobs.check.steps.map((step) => step.run).lastIndexOf('npm run guard:secrets')).toBeGreaterThan(at('npm run build'));
});
