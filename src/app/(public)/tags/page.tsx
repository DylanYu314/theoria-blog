import { tagsMeta, TagsView } from '../views/tags';

export const dynamic = 'force-dynamic';

export const generateMetadata = () => tagsMeta('en');

export default function TagsPage() {
  return TagsView({ locale: 'en' });
}
