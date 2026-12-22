import { categoryMeta, CategoryView } from '@/app/(public)/views/categories';
import type { Params } from '@/app/(public)/views/categories';

export const dynamic = 'force-dynamic';

export const generateMetadata = (props: Params) => categoryMeta('zh', props);

export default function ChineseCategoryPage(props: Params) {
  return CategoryView({ locale: 'zh', ...props });
}
