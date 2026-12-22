import { foldersMeta, FoldersView } from '../views/folders';

export const dynamic = 'force-dynamic';

export const generateMetadata = () => foldersMeta('en');

export default function FoldersPage() {
  return FoldersView({ locale: 'en' });
}
