import { readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';

/**
 * ⭐ GUARD 5 — dev-only routes never reach a production build (#101).
 *
 * `src/app/dev-sign-in/route.dev.ts` signs a browser in with no authentication
 * at all. It is safe only because `next.config.ts` puts `dev.ts` in
 * pageExtensions under PHASE_DEVELOPMENT_SERVER alone, so `next build` does not
 * see it as a route.
 *
 * ⛔ That is a claim about a build, so it is checked against the build. This
 * module reads `.next/app-path-routes-manifest.json` - the list Next itself
 * writes of every route it registered - not the config, and not the comment in
 * the route file.
 *
 * ⚠️ THE TRAP THIS GUARD IS SHAPED AROUND. "No dev route appears in the
 * manifest" is an assertion about an EMPTY result, and there are three ways to
 * get it for the wrong reason:
 *
 *   1. there are no dev route files at all, so nothing was ever at risk
 *   2. the manifest could not be read, so it contains nothing
 *   3. the manifest was read but the URLs are spelled differently than I look
 *      for, so nothing ever matches
 *
 * So the verdict carries its own evidence: how many dev route files were found
 * (must be ≥ 1), and how many ordinary routes were seen in the manifest (must
 * be ≥ MIN_KNOWN_ROUTES, and must include the ones named below). Only when both
 * hold does "found no dev routes in the build" mean anything.
 */

/** The extension that makes a file a route in development and nowhere else. */
export const DEV_ROUTE_SUFFIX = '.dev.ts';

/**
 * ⛔ Named routes that MUST be in any real manifest. A count alone would be
 * satisfied by a manifest of unrelated things; these are the proof that the
 * file I read is this app's route list.
 */
export const SENTINEL_ROUTES = ['/admin/posts', '/api/health'];

/** A manifest with fewer than this is not a build of this app. */
export const MIN_KNOWN_ROUTES = 10;

/** Every dev-only route file under the app tree. */
export function devRouteFiles(root = 'src/app'): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return; // an absent tree is caught by the "found at least one" control
    }
    for (const entry of entries) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (entry.endsWith(DEV_ROUTE_SUFFIX)) out.push(path.split(sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

/**
 * The URL a dev route file would serve if it were ever registered.
 *
 * Route groups such as (admin) are organisational and do not appear in the URL,
 * the same rule guard 2 applies.
 */
export function devRoutePathFor(file: string): string {
  return (
    '/' +
    file
      .replace(/^src\/app\//, '')
      .replace(new RegExp(`/route${DEV_ROUTE_SUFFIX.replace('.', '\\.')}$`), '')
      .split('/')
      .filter((segment) => !/^\(.*\)$/.test(segment))
      .join('/')
  );
}

export interface DevRouteVerdict {
  ok: boolean;
  findings: string[];
  /** Evidence the scan ran: the dev routes it knew to look for. */
  devRoutesChecked: string[];
  /** Evidence the manifest was real: how many routes it listed. */
  manifestRouteCount: number;
}

/**
 * @param manifest  the parsed app-path-routes-manifest.json, mapping a source
 *                  route path to the URL it serves
 * @param devFiles  dev-only route files found in the source tree
 */
export function checkBuiltManifest(
  manifest: Record<string, string>,
  devFiles: string[],
  sentinels: string[] = SENTINEL_ROUTES,
  minKnown: number = MIN_KNOWN_ROUTES,
): DevRouteVerdict {
  const findings: string[] = [];
  const urls = Object.values(manifest);
  const devUrls = devFiles.map(devRoutePathFor);

  // ⛔ CONTROL 1 - is there anything to find? Without a dev route file in the
  // tree, "no dev route leaked" is true of every build ever made, including one
  // where the mechanism is broken.
  if (devFiles.length === 0) {
    findings.push(
      `found no *${DEV_ROUTE_SUFFIX} files under the app tree, so this check proves nothing. ` +
        'If the dev sign-in route was deleted on purpose, delete this guard with it.',
    );
  }

  // ⛔ CONTROL 2 - did I read a real manifest? An unreadable or empty one
  // contains no dev routes and looks exactly like a clean build.
  if (urls.length < minKnown) {
    findings.push(
      `the manifest lists ${urls.length} routes, fewer than the ${minKnown} this app has. ` +
        'Either the build did not finish or I am reading the wrong file.',
    );
  }

  // ⛔ CONTROL 3 - am I matching URLs the way the manifest spells them? A
  // sentinel missing means my comparison would never match anything.
  for (const sentinel of sentinels) {
    if (!urls.includes(sentinel)) {
      findings.push(
        `the manifest does not contain ${sentinel}, which every build of this app has. ` +
          'My URL comparison is wrong, so finding no dev routes means nothing.',
      );
    }
  }

  // The rule itself.
  for (const devUrl of devUrls) {
    if (urls.includes(devUrl)) {
      findings.push(
        `⛔ ${devUrl} is in the production build. It signs a browser in with no ` +
          'authentication. pageExtensions is not gating on PHASE_DEVELOPMENT_SERVER.',
      );
    }
  }

  return {
    ok: findings.length === 0,
    findings,
    devRoutesChecked: devUrls,
    manifestRouteCount: urls.length,
  };
}
