import { searchMeta, SearchView } from '../views/search';

export const dynamic = 'force-dynamic';

export const generateMetadata = () => searchMeta('en');

export default function SearchPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return SearchView({ locale: 'en', ...props });
}
