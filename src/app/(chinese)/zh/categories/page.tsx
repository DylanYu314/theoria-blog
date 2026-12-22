import { categoriesMeta, CategoriesView } from '@/app/(public)/views/categories';

export const dynamic = 'force-dynamic';

export const generateMetadata = () => categoriesMeta('zh');

export default function ChineseCategoriesPage() {
  return CategoriesView({ locale: 'zh' });
}
