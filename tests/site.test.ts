import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import * as fixture from './fixtures/site';
import * as real from '../src/site';
import { SITE as seenByTheCode } from '@/site';

/** ⭐ #383. Where the site runs has to agree with `src/site.ts`. Yours, once you change it. */

describe('⛔ what the server is told agrees with src/site.ts', () => {
  it('the domain — and so the address a passkey belongs to', () => {
    const compose = parse(readFileSync('deploy/docker-compose.prod.yml', 'utf8')) as { services: { web: { environment: Record<string, string> } } };
    expect(compose.services.web.environment.BLOG_DOMAIN).toBe(real.SITE.domain);
  });

  it('the pictures', () => {
    expect(readFileSync('deploy/.env.prod.example', 'utf8')).toContain(`\nMEDIA_R2_PUBLIC_HOST=${real.SITE.mediaHost}\n`);
  });
});

it('⚠️ the other tests get the fixture, and it has everything the real one has', () => {
  expect(seenByTheCode).toBe(fixture.SITE);
  expect(Object.keys(fixture).sort()).toEqual(Object.keys(real).sort());
  expect(Object.keys(fixture.SITE).sort()).toEqual(Object.keys(real.SITE).sort());
});
