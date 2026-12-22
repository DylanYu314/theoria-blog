import { searchMeta, SearchView } from '@/app/(public)/views/search';

export const dynamic = 'force-dynamic';

export const generateMetadata = () => searchMeta('zh');

export default function ChineseSearchPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return SearchView({ locale: 'zh', ...props });
}
