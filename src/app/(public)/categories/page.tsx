import { categoriesMeta, CategoriesView } from '../views/categories';

export const dynamic = 'force-dynamic';

export const generateMetadata = () => categoriesMeta('en');

export default function CategoriesPage() {
  return CategoriesView({ locale: 'en' });
}
