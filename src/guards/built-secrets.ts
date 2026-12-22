import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * ⭐ GUARD 6 — no secret is in what was built (#380).
 *
 * A build can copy the value of a variable into its output: that is what `NEXT_PUBLIC_`
 * is for, and it happens to anything a page is worked out from at build time. Reading the
 * source cannot rule it out, so CI builds with a recognisable fake in every variable and
 * looks for the fakes in the result.
 *
 * ⛔ THE CONTROL. "No fake was found" is also what a broken search says. The media host is
 * SUPPOSED to be in the build — it is in the CSP — so its fake has to be found.
 */

/** ⚠️ Named, each with its reason. Everything else in the example file is treated as secret. */
export const MEANT_TO_BE_PUBLIC: Record<string, string> = {
  MEDIA_R2_PUBLIC_HOST: 'the address readers fetch pictures from, and part of the CSP',
};

export function variableNames(example: string): string[] {
  return [...example.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]!);
}

/** ⚠️ Lower case and hyphens only, so the media host's is still a valid hostname. */
export const fakeFor = (name: string) => `guard6-${name.toLowerCase().replaceAll('_', '-')}-fake`;

/** `.next/cache` is the build's own scratch, and is not copied into the image. */
export function builtFiles(root = '.next'): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (path === join(root, 'cache')) continue;
      if (statSync(path).isDirectory()) walk(path);
      else out.push(path);
    }
  };
  walk(root);
  return out;
}

export interface SecretVerdict {
  ok: boolean;
  findings: string[];
  filesRead: number;
  namesChecked: string[];
}

export function checkBuiltSecrets(names: readonly string[], files: readonly string[], read = (file: string) => readFileSync(file, 'latin1')): SecretVerdict {
  const findings: string[] = [];
  const secret = names.filter((name) => !(name in MEANT_TO_BE_PUBLIC));
  const seen = new Set<string>();

  for (const file of files) {
    const text = read(file);
    if (!text.includes('guard6-')) continue;
    for (const name of names) {
      if (!text.includes(fakeFor(name))) continue;
      seen.add(name);
      if (secret.includes(name)) findings.push(`${name} is in ${file}`);
    }
  }

  if (secret.length === 0) findings.push('no secret names were read from the example file, so nothing was looked for');
  for (const name of Object.keys(MEANT_TO_BE_PUBLIC)) {
    if (!seen.has(name)) findings.push(`${name} was not found and should have been: this build was not made with the fakes, or the search is broken`);
  }
  return { ok: findings.length === 0, findings, filesRead: files.length, namesChecked: secret };
}
