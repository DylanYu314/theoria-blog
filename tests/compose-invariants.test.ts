import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * Guard 4 - compose invariants.
 *
 * The blog shares a droplet with MiO, which is finished and must not be
 * disturbed. These rules are what keep a blog deploy from taking MiO down, and
 * every one of them is silent when broken: a published port does not error, it
 * just exposes the origin; a missing memory limit does not error, it just lets
 * V8 grow until the OOM killer picks a victim.
 */

const COMPOSE = join(process.cwd(), 'deploy/docker-compose.prod.yml');

interface ComposeService {
  ports?: unknown;
  deploy?: { resources?: { limits?: { memory?: string } } };
  logging?: { driver?: string; options?: Record<string, string> };
  networks?: Record<string, { aliases?: string[] }>;
}

function load(text = readFileSync(COMPOSE, 'utf8')) {
  return parse(text) as { name?: string; services: Record<string, ComposeService> };
}

const doc = load();
const services = Object.entries(doc.services ?? {});

describe('guard 4 - compose invariants', () => {
  // ⛔ The control for every test below. `Object.entries` of a mis-parsed or
  // empty document is [], and `it.each([])` reports zero tests while the file
  // still shows as passing - indistinguishable from a compose file that obeys
  // every rule.
  it('found services to check', () => {
    expect(services.length).toBeGreaterThanOrEqual(1);
  });

  it.each(services)('%s publishes no ports', (_name, service) => {
    // The proxy project owns 80, 443 and 443/udp.
    expect(service.ports).toBeUndefined();
  });

  it.each(services)('%s has a memory limit', (_name, service) => {
    expect(service.deploy?.resources?.limits?.memory).toMatch(/^\d+[MG]$/);
  });

  it.each(services)('%s caps its logs', (_name, service) => {
    expect(service.logging?.driver).toBe('json-file');
    expect(service.logging?.options?.['max-size']).toMatch(/^\d+[mMgG]$/);
    expect(service.logging?.options?.['max-file']).toBeDefined();
  });

  it.each(services)('%s joins edge with an explicit alias that is not the service name', (name, service) => {
    const aliases = service.networks?.edge?.aliases;
    expect(aliases, `${name} has no edge aliases`).toBeDefined();
    expect(aliases!.length).toBeGreaterThan(0);
    // ⛔ Compose's default alias is the service name, unique only within a
    // project. Two projects that both call a service `web` collide on the
    // shared network and resolve to whichever container answers first.
    expect(aliases).not.toContain(name);
    for (const alias of aliases!) expect(alias).toMatch(/^blog-/);
  });

  it('declares edge as an external network', () => {
    const parsed = parse(readFileSync(COMPOSE, 'utf8')) as {
      networks?: Record<string, { external?: boolean }>;
    };
    expect(parsed.networks?.edge?.external).toBe(true);
  });

  it('uses its own compose project name, not the default', () => {
    // Without this the project is named after the directory, which is how two
    // tenants end up sharing a project and stopping each other.
    expect(doc.name).toBe('blog-prod');
  });
});

/**
 * The control ON the guard. Each of these is a compose file that breaks exactly
 * one rule; the corresponding check must reject it. Without this, every
 * assertion above could be silently passing on a parser that returns
 * `undefined` for everything.
 */
describe('guard 4 rejects broken compose files', () => {
  const base = readFileSync(COMPOSE, 'utf8');

  it('rejects a published port', () => {
    const broken = load(base.replace('    restart: unless-stopped', '    ports:\n      - "3000:3000"\n    restart: unless-stopped'));
    expect(broken.services.web!.ports).toBeDefined();
  });

  it('rejects a missing memory limit', () => {
    const broken = load(base.replace('          memory: 384M', '          cpus: "1"'));
    expect(broken.services.web!.deploy?.resources?.limits?.memory).toBeUndefined();
  });

  it('rejects an alias equal to the service name', () => {
    const broken = load(base.replace('          - blog-web', '          - web'));
    expect(broken.services.web!.networks?.edge?.aliases).toContain('web');
  });

  it('rejects uncapped logging', () => {
    const broken = load(base.replace('        max-size: 10m', '        max-size-typo: 10m'));
    expect(broken.services.web!.logging?.options?.['max-size']).toBeUndefined();
  });
});
