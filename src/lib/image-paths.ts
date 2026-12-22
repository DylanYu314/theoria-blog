/**
 * The denylist that decides whether a commit builds an image, in one place.
 *
 * ⚠️ GitHub Actions cannot read `paths-ignore` from a file - it has to be
 * literal YAML - so this module cannot be the single source of truth the way I
 * would like. It is the source the *code* uses, and `tests/image-paths.test.ts`
 * asserts the workflows still agree with it. Three copies that are checked
 * beats three copies that are hoped about.
 *
 * ⛔ This is a DENYLIST, never an allowlist. Only things that cannot change
 * behaviour belong in it, and never the privacy policy page - guard 3 would go
 * blind in exactly the direction it exists to cover.
 */

/** Must stay identical to `paths-ignore` in ci.yml and image.yml. */
export const IMAGE_PATHS_IGNORE = ['**/*.md', 'docs/**', 'LICENSE', '.gitignore'] as const;

/**
 * The same denylist as git pathspecs, for `git log`.
 *
 * ⭐ I use git's own matcher rather than writing a glob matcher, because a glob
 * matcher of mine is a second thing that can disagree with the workflow.
 * A leading `**\/` matches at every depth *including the top level*, so
 * `**\/*.md` covers a root-level README.md as well as docs/adr/0001.md.
 */
export function imageExcludePathspecs(): string[] {
  return IMAGE_PATHS_IGNORE.map((pattern) =>
    // Literal names need no glob magic; patterns do. Marking a literal as a
    // glob would still work, but `:(exclude)LICENSE` says what it means.
    pattern.includes('*') ? `:(exclude,glob)${pattern}` : `:(exclude)${pattern}`,
  );
}

/** The full argument list for "the newest commit that would have built an image". */
export function lastImageCommitArgs(ref = 'HEAD'): string[] {
  return ['log', '-1', '--format=%H', ref, '--', '.', ...imageExcludePathspecs()];
}
