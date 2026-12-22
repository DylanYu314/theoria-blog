import { tagMeta, TagView } from '@/app/(public)/views/tags';
import type { Params } from '@/app/(public)/views/tags';

export const dynamic = 'force-dynamic';

export const generateMetadata = (props: Params) => tagMeta('zh', props);

export default function ChineseTagPage(props: Params) {
  return TagView({ locale: 'zh', ...props });
}
