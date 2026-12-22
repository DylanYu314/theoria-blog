import { postMeta, PostView } from '../../views/post';
import type { PostParams } from '../../views/post';

/**
 * ⛔ THE THREE THINGS THAT ARE NEVER ALLOWED HERE, and Next's defaults fight
 * all of them (ADR-0001, §2.3):
 *
 *   1. generateStaticParams over posts - it is absent, and must stay absent
 *   2. a database read at module top level, or in anything Next prerenders
 *   3. output: 'export'
 *
 * ⭐ The free test for all three is already in ci.yml: `next build` with
 * DATABASE_URL UNSET. A route that enumerated posts at build time would crash
 * there, because GitHub Actions has no database. That is the whole guarantee,
 * and it costs one CI step.
 *
 * force-dynamic says the same thing out loud, but it is a line someone could
 * delete - the build step and guard 1 (#39) are what make it permanent.
 */
export const dynamic = 'force-dynamic';

export const generateMetadata = (props: PostParams) => postMeta('en', props);

export default function PostPage(props: PostParams) {
  return PostView({ locale: 'en', ...props });
}
