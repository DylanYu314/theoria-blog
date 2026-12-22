import { readFileSync } from 'node:fs';
import { builtFiles, checkBuiltSecrets, fakeFor, variableNames } from './built-secrets';

/**
 * ⭐ Guard 6's CLI (#380). Twice in CI: `--fakes` prints the values to build with, and
 * with no argument it reads what was built.
 */
const names = variableNames(readFileSync('deploy/.env.prod.example', 'utf8'));

if (process.argv.includes('--fakes')) {
  for (const name of names) console.log(`${name}=${fakeFor(name)}`);
} else {
  const verdict = checkBuiltSecrets(names, builtFiles());
  console.log(`files read: ${verdict.filesRead}`);
  console.log(`looked for: ${verdict.namesChecked.join(', ')}`);
  for (const finding of verdict.findings) console.error(finding);
  if (!verdict.ok) process.exit(1);
  console.log('no secret is in the build');
}
