import { readFileSync } from 'node:fs';
import { checkBuiltManifest, devRouteFiles } from './dev-routes';

/**
 * ⭐ Guard 5's CLI, run in CI immediately after `next build` (#101).
 *
 * ⛔ It reads the manifest the build just wrote. Verify by fetching the
 * artefact, never by reading an exit code - and the artefact for "is this route
 * in the build" is the build's own route list.
 */

const MANIFEST = '.next/app-path-routes-manifest.json';

function main(): void {
  let manifest: Record<string, string>;
  try {
    manifest = JSON.parse(readFileSync(MANIFEST, 'utf8')) as Record<string, string>;
  } catch (error) {
    // ⛔ Loudly, and as a FAILURE. A missing manifest read as "no dev routes
    // found" is the exact way this guard would pass while measuring nothing.
    console.error(`could not read ${MANIFEST} - run \`npm run build\` first.`);
    console.error(String(error));
    process.exit(1);
  }

  const files = devRouteFiles();
  const verdict = checkBuiltManifest(manifest, files);

  // The evidence, printed whether it passed or failed, so a green run says what
  // it actually looked at.
  console.log(`dev-only route files found: ${files.length || 'NONE'}`);
  for (const file of files) console.log(`  ${file}`);
  console.log(`routes in the built manifest: ${verdict.manifestRouteCount}`);
  console.log(`dev URLs checked for:         ${verdict.devRoutesChecked.join(', ') || 'NONE'}`);

  if (!verdict.ok) {
    console.error('');
    for (const finding of verdict.findings) console.error(finding);
    process.exit(1);
  }

  console.log('');
  console.log('no dev-only route reached the production build');
}

main();
