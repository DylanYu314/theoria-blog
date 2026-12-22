import { foldersMeta, FoldersView } from '@/app/(public)/views/folders';

export const dynamic = 'force-dynamic';

export const generateMetadata = () => foldersMeta('zh');

export default function ChineseFoldersPage() {
  return FoldersView({ locale: 'zh' });
}
