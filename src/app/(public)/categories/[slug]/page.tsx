import { categoryMeta, CategoryView } from '../../views/categories';
import type { Params } from '../../views/categories';

export const dynamic = 'force-dynamic';

export const generateMetadata = (props: Params) => categoryMeta('en', props);

export default function CategoryPage(props: Params) {
  return CategoryView({ locale: 'en', ...props });
}
