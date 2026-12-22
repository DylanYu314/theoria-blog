/**
 * ⭐ ONE URL for the published stylesheet, used by both things that need it.
 *
 * The public pages link it, and the editor's "View as published" iframe links
 * the SAME url (#141). Before this there was no url at all: the stylesheet was
 * `import`ed by the public layout, so Next bundled it for public routes only and
 * gave it a content-hashed name nothing else could name.
 *
 * ⛔ That is why the preview was unstyled, and the preview is the one screen
 * whose entire job is showing me what the published page looks like. Measured on
 * 2026-09-18: `/` carried a <link> to the hashed file and `/admin/posts/new`
 * carried no stylesheet at all.
 *
 * ⚠️ A SECOND copy of the css for the preview would have been the obvious fix
 * and the wrong one - two files drift, and they would drift in exactly the
 * direction that makes the preview lie again.
 */

/** Where the file lives. `public/post.css` is served verbatim at this path. */
export const POST_STYLESHEET_PATH = '/post.css';

/**
 * The file on disk, for the tests that read it.
 *
 * ⚠️ Four test files had this path typed out as a string literal. Moving the
 * stylesheet meant editing four copies, and a fifth test written tomorrow would
 * have made five. One constant, imported.
 */
export const POST_STYLESHEET_FILE = 'public/post.css';

/**
 * ⭐ The cache-buster is the BUILD, not the file's contents.
 *
 * Moving out of Next's pipeline gave up content hashing, which is what made a
 * changed stylesheet reach readers immediately. `GIT_SHA` restores the same
 * property by a different route: the image is rebuilt on every push that changes
 * anything, so a css change always produces a new url.
 *
 * ⚠️ It over-invalidates - a docs-only image rebuild changes the url with no css
 * change. That costs one download. Under-invalidating costs a reader a stale
 * stylesheet for a year, so the asymmetry is the right way round.
 *
 * ⛔ `unknown` in dev and in any image not built by image.yml - the same value
 * /api/health reports, and the same reason: a build that cannot say what it is
 * should not claim to be cacheable forever.
 *
 * ⚠️ `image.yml` passes the SHORT sha, so this is seven characters in
 * production - `?v=2e2807e`, matching what /api/health reports. Not the forty
 * `npm run image-commit` prints; that is a different value for a different job.
 */
export function postStylesheetHref(sha: string | undefined = process.env.GIT_SHA): string {
  const version = (sha ?? '').trim() || 'unknown';
  return `${POST_STYLESHEET_PATH}?v=${encodeURIComponent(version)}`;
}
