import { postMeta, PostView } from '@/app/(public)/views/post';
import type { PostParams } from '@/app/(public)/views/post';

/** ⛔ Same three rules as the post page. No generateStaticParams, no build-time read. */
export const dynamic = 'force-dynamic';

export const generateMetadata = (props: PostParams) => postMeta('zh', props);

export default function ChinesePostPage(props: PostParams) {
  return PostView({ locale: 'zh', ...props });
}
