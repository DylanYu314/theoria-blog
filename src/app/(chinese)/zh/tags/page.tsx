import { tagsMeta, TagsView } from '@/app/(public)/views/tags';

export const dynamic = 'force-dynamic';

export const generateMetadata = () => tagsMeta('zh');

export default function ChineseTagsPage() {
  return TagsView({ locale: 'zh' });
}
